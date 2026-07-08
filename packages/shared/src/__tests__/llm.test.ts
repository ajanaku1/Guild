import { describe, it, expect, vi } from 'vitest';
import { createLlm, loadLlmConfig } from '../llm.js';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

const cfg = { apiKey: 'sk-test', model: 'claude-sonnet-5', baseURL: 'https://api.anthropic.com' };

describe('loadLlmConfig', () => {
  it('reads key/model/baseURL with sensible defaults', () => {
    const c = loadLlmConfig({ LLM_API_KEY: 'k' });
    expect(c.apiKey).toBe('k');
    expect(c.model).toBeTruthy();
    expect(c.baseURL).toMatch(/anthropic/);
  });
  it('throws when the API key is missing', () => {
    expect(() => loadLlmConfig({})).toThrow(/LLM_API_KEY/);
  });
});

describe('LlmClient.complete', () => {
  it('sends a messages request and returns the text content', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ content: [{ type: 'text', text: 'hello world' }] }));
    const llm = createLlm(cfg, fetchImpl as unknown as typeof fetch);

    const out = await llm.complete('say hi', { system: 'be terse', maxTokens: 100 });

    expect(out).toBe('hello world');
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/\/v1\/messages$/);
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBe('claude-sonnet-5');
    expect(body.system).toBe('be terse');
    expect(body.messages[0]).toMatchObject({ role: 'user', content: 'say hi' });
  });

  it('throws with status + detail on a non-retryable 4xx response', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: 'bad request' } }, 400));
    const llm = createLlm(cfg, fetchImpl as unknown as typeof fetch);
    await expect(llm.complete('x')).rejects.toThrow(/400.*bad request/);
    expect(fetchImpl).toHaveBeenCalledTimes(1); // 4xx verdicts are never retried
  });

  it('retries 5xx/429 responses and network failures, then surfaces the error', async () => {
    const fetchImpl = vi
      .fn<() => Promise<Response>>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse({ error: { message: 'overloaded' } }, 529))
      .mockResolvedValueOnce(jsonResponse({ content: [{ type: 'text', text: 'recovered' }] }));
    const llm = createLlm(cfg, fetchImpl as unknown as typeof fetch, [0, 0]);
    expect(await llm.complete('x')).toBe('recovered');
    expect(fetchImpl).toHaveBeenCalledTimes(3);

    const alwaysDown = vi.fn(async () => jsonResponse({ error: { message: 'overloaded' } }, 529));
    const llm2 = createLlm(cfg, alwaysDown as unknown as typeof fetch, [0, 0]);
    await expect(llm2.complete('x')).rejects.toThrow(/529.*overloaded/);
    expect(alwaysDown).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('concatenates multiple text blocks', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }),
    );
    const llm = createLlm(cfg, fetchImpl as unknown as typeof fetch);
    expect(await llm.complete('x')).toBe('ab');
  });
});
