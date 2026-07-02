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

/** Construct a CROO AgentClient from a resolved config. */
export function createClient(config: AgentConfig): AgentClient {
  return new AgentClient(
    { baseURL: config.baseURL, wsURL: config.wsURL, rpcURL: config.rpcURL },
    config.sdkKey,
  );
}
