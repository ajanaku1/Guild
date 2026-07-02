type Env = Record<string, string | undefined>;

export interface ForemanConfig {
  /** Working-capital budget per order for subcontract spend (tier-level). */
  budgetUsdc: string;
  /** Foreman's own SLA to its buyer; must exceed the worst-case parallel sub-order. */
  foremanSlaSec: number;
  /** Guild Registry serviceId for Notary, so results route through verification. */
  notaryServiceId: string;
  /** Notary's flat price, reserved against the budget per verification. */
  notaryPriceUsdc: string;
  registryUrl: string;
  /** Foreman's AA wallet address, for the live pre-flight USDC purse check. */
  walletAddress?: string;
}

function required(env: Env, key: string): string {
  const value = env[key];
  if (!value) throw new Error(`missing required env var: ${key}`);
  return value;
}

/** Load Foreman's tier + coordination config from the environment. */
export function loadForemanConfig(env: Env = process.env): ForemanConfig {
  return {
    budgetUsdc: env.FOREMAN_BUDGET_USDC ?? '0.60',
    foremanSlaSec: Number(env.FOREMAN_SLA_SEC ?? 3600),
    notaryServiceId: required(env, 'NOTARY_SERVICE_ID'),
    notaryPriceUsdc: env.NOTARY_PRICE ?? '0.15',
    registryUrl: required(env, 'REGISTRY_URL'),
    ...(env.FOREMAN_WALLET_ADDRESS ? { walletAddress: env.FOREMAN_WALLET_ADDRESS } : {}),
  };
}
