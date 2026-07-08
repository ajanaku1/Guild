type Env = Record<string, string | undefined>;

export interface ForemanConfig {
  /** Working-capital budget per order for subcontract spend (tier-level cap). */
  budgetUsdc: string;
  /** Foreman's margin as a percentage of the order price (default 20); never enters the spend budget. */
  profitPct: number;
  /** Foreman's own SLA to its buyer; must exceed the worst-case parallel sub-order. */
  foremanSlaSec: number;
  /** Only hire workers whose committed SLA is at most this many seconds (unset = the cascade window). */
  maxWorkerSlaSec?: number;
  /** Guild Registry serviceId for Notary, so results route through verification. */
  notaryServiceId: string;
  /** Notary's flat price, reserved against the budget per verification (ignored when notaryFeePct is set). */
  notaryPriceUsdc: string;
  /** Notary's fee as a percentage of each worker's fee (NOTARY_PRICE=10% → 10). */
  notaryFeePct?: number;
  registryUrl: string;
  /** Foreman's AA wallet address, for the live pre-flight USDC purse check. */
  walletAddress?: string;
  /** Foreman's own serviceId, excluded from hiring (self-hire guard). */
  foremanServiceId?: string;
  /** Base URL for CROO's public store API; unset disables live store discovery. */
  crooPublicApiUrl?: string;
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
    profitPct: Number(env.FOREMAN_PROFIT_PCT ?? 20),
    foremanSlaSec: Number(env.FOREMAN_SLA_SEC ?? 3600),
    ...(env.FOREMAN_WORKER_SLA_SEC ? { maxWorkerSlaSec: Number(env.FOREMAN_WORKER_SLA_SEC) } : {}),
    notaryServiceId: required(env, 'NOTARY_SERVICE_ID'),
    ...notaryPricing(env.NOTARY_PRICE),
    registryUrl: required(env, 'REGISTRY_URL'),
    ...(env.FOREMAN_WALLET_ADDRESS ? { walletAddress: env.FOREMAN_WALLET_ADDRESS } : {}),
    ...(env.FOREMAN_SERVICE_ID ? { foremanServiceId: env.FOREMAN_SERVICE_ID } : {}),
    ...crooPublicApi(env),
  };
}

/** NOTARY_PRICE is either flat USDC ("0.15") or a percentage of each worker's fee ("10%"). */
function notaryPricing(raw: string | undefined): Pick<ForemanConfig, 'notaryPriceUsdc' | 'notaryFeePct'> {
  const value = (raw ?? '0.15').trim();
  if (value.endsWith('%')) {
    const pct = Number(value.slice(0, -1));
    if (!Number.isFinite(pct) || pct <= 0) throw new Error(`invalid NOTARY_PRICE percentage: "${value}"`);
    return { notaryPriceUsdc: '0', notaryFeePct: pct };
  }
  return { notaryPriceUsdc: value };
}

/** Live store discovery is on by default; FOREMAN_LIVE_DISCOVERY=off disables it. */
function crooPublicApi(env: Env): Pick<ForemanConfig, 'crooPublicApiUrl'> {
  const flag = (env.FOREMAN_LIVE_DISCOVERY ?? 'on').toLowerCase();
  if (flag === 'off' || flag === 'false' || flag === '0') return {};
  return { crooPublicApiUrl: env.CROO_PUBLIC_API_URL ?? env.CROO_API_URL ?? 'https://api.croo.network' };
}
