/**
 * Minimal LLM wrapper over the Anthropic Messages API, used for plan /
 * synthesize / adversarial-critique. `fetchImpl` is injectable for testing.
 */

import { isTransientNetworkError } from './client.js';

const ANTHROPIC_VERSION = '2023-06-01';
const DEFAULT_MODEL = 'claude-sonnet-5';
const DEFAULT_BASE_URL = 'https://api.anthropic.com';
const DEFAULT_MAX_TOKENS = 2048;
/** Hard cap per request: a hung socket must fail the call, not freeze the caller's whole run. */
const REQUEST_TIMEOUT_MS = 120_000;
/** Transient network failures and 429/5xx responses retry on this backoff schedule. */
const RETRY_DELAYS_MS = [1_000, 5_000];

export interface LlmConfig {
  apiKey: string;
  model: string;
  baseURL: string;
}

export interface CompleteOptions {
  system?: string;
  maxTokens?: number;
}

export interface LlmClient {
  complete(prompt: string, opts?: CompleteOptions): Promise<string>;
}

type Env = Record<string, string | undefined>;

/** Load LLM config from env; only the API key is required. */
export function loadLlmConfig(env: Env = process.env): LlmConfig {
  const apiKey = env.LLM_API_KEY;
  if (!apiKey) throw new Error('missing required env var: LLM_API_KEY');
  return {
    apiKey,
    model: env.LLM_MODEL ?? DEFAULT_MODEL,
    baseURL: env.LLM_BASE_URL ?? DEFAULT_BASE_URL,
  };
}

interface MessagesResponse {
  content?: Array<{ type: string; text?: string }>;
}

/** Extract and concatenate the text blocks from a Messages API response. */
function extractText(data: MessagesResponse): string {
  return (data.content ?? [])
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
}

export function createLlm(config: LlmConfig, fetchImpl: typeof fetch = fetch, retryDelaysMs: readonly number[] = RETRY_DELAYS_MS): LlmClient {
  async function request(prompt: string, opts: CompleteOptions): Promise<string> {
    const res = await fetchImpl(`${config.baseURL}/v1/messages`, {
      method: 'POST',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        'content-type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: opts.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(opts.system ? { system: opts.system } : {}),
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(`LLM request failed (${res.status}): ${describeLlmError(data)}`);
      (err as Error & { retryable?: boolean }).retryable = res.status === 429 || res.status >= 500;
      throw err;
    }
    if (!data || typeof data !== 'object') throw new Error(`LLM returned a malformed body (${res.status})`);
    return extractText(data as MessagesResponse);
  }

  return {
    async complete(prompt, opts = {}): Promise<string> {
      for (let attempt = 0; ; attempt++) {
        try {
          return await request(prompt, opts);
        } catch (err) {
          const delay = retryDelaysMs[attempt];
          const retryable = isTransientNetworkError(err) || (err as Error & { retryable?: boolean }).retryable === true;
          if (delay === undefined || !retryable) throw err;
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    },
  };
}

function describeLlmError(data: unknown): string {
  const err = data && typeof data === 'object' ? (data as { error?: { message?: string } }).error : undefined;
  return err?.message ?? JSON.stringify(data);
}
