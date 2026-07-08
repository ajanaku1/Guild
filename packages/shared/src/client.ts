import { AgentClient } from '@croo-network/sdk';

/** Resolved CROO connection config for a single agent identity. */
export interface AgentConfig {
  baseURL: string;
  wsURL: string;
  rpcURL: string;
  sdkKey: string;
}

type Env = Record<string, string | undefined>;

function require(env: Env, key: string): string {
  const value = env[key];
  if (!value) throw new Error(`missing required env var: ${key}`);
  return value;
}

/**
 * Load an agent's CROO config from the environment. Shared CROO_* vars plus a
 * per-agent `${PREFIX}_SDK_KEY` (e.g. FOREMAN_SDK_KEY, NOTARY_SDK_KEY), so both
 * identities read from one env with distinct keys.
 */
export function loadAgentConfig(prefix: string, env: Env = process.env): AgentConfig {
  return {
    baseURL: require(env, 'CROO_API_URL'),
    wsURL: require(env, 'CROO_WS_URL'),
    rpcURL: env.BASE_RPC_URL ?? 'https://mainnet.base.org',
    sdkKey: require(env, `${prefix}_SDK_KEY`),
  };
}

/** Construct a CROO AgentClient from a resolved config, with transient-error retry on reads. */
export function createClient(config: AgentConfig): AgentClient {
  const client = new AgentClient(
    { baseURL: config.baseURL, wsURL: config.wsURL, rpcURL: config.rpcURL },
    config.sdkKey,
  );
  return withTransientRetry(client, RETRYABLE_READS);
}

/**
 * Read-only client methods that are safe to blind-retry: repeating them can't
 * duplicate a negotiation, payment, or delivery. Writes are NOT listed here —
 * their retry policies live in the provider loop / orchestrator, which know
 * whether the operation actually landed.
 */
const RETRYABLE_READS = ['getOrder', 'getNegotiation', 'getDelivery', 'listOrders', 'listNegotiations'] as const;

const RETRY_DELAYS_MS = [1_000, 3_000];

/**
 * Connect an agent's websocket at startup, retrying indefinitely on transient
 * network failures — a serving agent is useless without its stream, so dying
 * on a boot-time blip just trades an outage for a manual restart.
 */
export async function connectWebSocketWithRetry<S>(
  client: { connectWebSocket(): Promise<S> },
  logger: { error(msg: string, ...args: unknown[]): void } = console,
  delayMs = 10_000,
): Promise<S> {
  for (;;) {
    try {
      return await client.connectWebSocket();
    } catch (err) {
      if (!isTransientNetworkError(err)) throw err;
      logger.error(`websocket connect failed, retrying in ${delayMs / 1000}s:`, err instanceof Error ? err.message : err);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** True for errors that look like a flaky connection rather than an API verdict. */
export function isTransientNetworkError(err: unknown): boolean {
  const seen = new Set<unknown>();
  for (let e = err; e && !seen.has(e); e = (e as { cause?: unknown }).cause) {
    seen.add(e);
    const msg = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string }).code ?? '';
    if (/fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|UND_ERR|socket hang up|network|Connect Timeout/i.test(`${msg} ${code}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Wrap the named methods so transient network failures are retried with a short
 * backoff (the CROO API sits behind a distant load balancer and flaps in
 * practice). Non-transient errors (4xx verdicts etc.) surface immediately.
 */
export function withTransientRetry<T extends object>(
  client: T,
  methods: readonly (keyof T & string)[],
  delaysMs: readonly number[] = RETRY_DELAYS_MS,
): T {
  const wrap = new Set<string>(methods);
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver) as unknown;
      if (typeof prop !== 'string' || !wrap.has(prop) || typeof value !== 'function') return value;
      const method = value as (...args: unknown[]) => Promise<unknown>;
      return async (...args: unknown[]) => {
        for (let attempt = 0; ; attempt++) {
          try {
            return await method.apply(target, args);
          } catch (err) {
            const delay = delaysMs[attempt];
            if (delay === undefined || !isTransientNetworkError(err)) throw err;
            await new Promise((r) => setTimeout(r, delay));
          }
        }
      };
    },
  });
}
