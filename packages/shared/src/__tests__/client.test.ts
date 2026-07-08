import { describe, it, expect, vi } from 'vitest';
import { loadAgentConfig, withTransientRetry, isTransientNetworkError } from '../client.js';

const base = {
  CROO_API_URL: 'https://api.croo.network',
  CROO_WS_URL: 'wss://api.croo.network/ws',
  BASE_RPC_URL: 'https://mainnet.base.org',
  FOREMAN_SDK_KEY: 'croo_sk_foreman',
};

describe('loadAgentConfig', () => {
  it('reads the API/WS/RPC config and the prefixed SDK key', () => {
    const cfg = loadAgentConfig('FOREMAN', base);
    expect(cfg.baseURL).toBe('https://api.croo.network');
    expect(cfg.wsURL).toBe('wss://api.croo.network/ws');
    expect(cfg.rpcURL).toBe('https://mainnet.base.org');
    expect(cfg.sdkKey).toBe('croo_sk_foreman');
  });

  it('throws a clear error when the agent SDK key is missing', () => {
    const { FOREMAN_SDK_KEY: _omit, ...withoutKey } = base;
    expect(() => loadAgentConfig('FOREMAN', withoutKey)).toThrow(/FOREMAN_SDK_KEY/);
  });

  it('throws when a required API URL is missing', () => {
    const { CROO_API_URL: _omit, ...withoutApi } = base;
    expect(() => loadAgentConfig('FOREMAN', withoutApi)).toThrow(/CROO_API_URL/);
  });
});

describe('isTransientNetworkError', () => {
  it('recognizes undici fetch failures, including via the error cause chain', () => {
    const cause = Object.assign(new Error('Connect Timeout Error'), { code: 'UND_ERR_CONNECT_TIMEOUT' });
    expect(isTransientNetworkError(new TypeError('fetch failed', { cause }))).toBe(true);
    expect(isTransientNetworkError(Object.assign(new Error('lookup'), { code: 'ENOTFOUND' }))).toBe(true);
  });

  it('does not flag API verdicts as transient', () => {
    expect(isTransientNetworkError(new Error('croo: INVALID_PARAMETERS (code=400, http=400): bad'))).toBe(false);
    expect(isTransientNetworkError(new Error('hire timed out for service abc'))).toBe(false);
  });
});

describe('withTransientRetry', () => {
  it('retries a wrapped method on transient failure and returns the eventual result', async () => {
    const getOrder = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce('order');
    const client = withTransientRetry({ getOrder }, ['getOrder'], [0, 0]);
    await expect(client.getOrder()).resolves.toBe('order');
    expect(getOrder).toHaveBeenCalledTimes(2);
  });

  it('gives up after the delay schedule is exhausted', async () => {
    const getOrder = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = withTransientRetry({ getOrder }, ['getOrder'], [0, 0]);
    await expect(client.getOrder()).rejects.toThrow('fetch failed');
    expect(getOrder).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('does not retry non-transient errors or unwrapped methods', async () => {
    const getOrder = vi.fn(async () => {
      throw new Error('croo: NOT_FOUND (code=404, http=404)');
    });
    const payOrder = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const client = withTransientRetry({ getOrder, payOrder }, ['getOrder'], [0, 0]);
    await expect(client.getOrder()).rejects.toThrow('NOT_FOUND');
    expect(getOrder).toHaveBeenCalledTimes(1);
    await expect(client.payOrder()).rejects.toThrow('fetch failed');
    expect(payOrder).toHaveBeenCalledTimes(1); // writes are never blind-retried
  });
});
