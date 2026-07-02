import { describe, it, expect } from 'vitest';
import { loadAgentConfig } from '../client.js';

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
