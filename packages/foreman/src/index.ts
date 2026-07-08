import {
  loadAgentConfig,
  createClient,
  loadLlmConfig,
  createLlm,
  RegistryClient,
  readUsdcBalance,
  serve,
  hire,
  CrooPublicClient,
  connectWebSocketWithRetry,
} from '@guild/shared';
import { orchestrate, type OrchestrateDeps, type HireFn } from './orchestrate.js';
import { createCrewDiscovery } from './crew.js';
import { ReputationLedger } from './reputation.js';
import { createDossierHandler, type UploadFn } from './handler.js';
import { loadForemanConfig } from './config.js';

async function main(): Promise<void> {
  const env = process.env;
  const agentConfig = loadAgentConfig('FOREMAN', env);
  const cfg = loadForemanConfig(env);
  const client = createClient(agentConfig);
  const registry = new RegistryClient(cfg.registryUrl);
  const llm = createLlm(loadLlmConfig(env));

  // One WebSocket per SDK key (CROO policy): provider serving and outbound
  // hires share this stream, or the second connection gets refused.
  const stream = await connectWebSocketWithRetry(client);
  const hireFn: HireFn = (serviceId, requirements, opts) => hire(client, { serviceId, requirements }, { ...opts, stream });
  const getPurseBalance = async (): Promise<string> =>
    cfg.walletAddress ? readUsdcBalance(agentConfig.rpcURL, cfg.walletAddress) : (env.FOREMAN_PURSE_USDC ?? '0');

  const croo = cfg.crooPublicApiUrl ? new CrooPublicClient(cfg.crooPublicApiUrl) : undefined;
  const discover = createCrewDiscovery({
    registry: { discover: (query) => registry.discover(query) },
    ...(croo ? { croo } : {}),
  });

  const deps: OrchestrateDeps = {
    registry: { discover },
    hire: hireFn,
    llm,
    notaryServiceId: cfg.notaryServiceId,
    notaryPriceUsdc: cfg.notaryPriceUsdc,
    ...(cfg.notaryFeePct !== undefined ? { notaryFeePct: cfg.notaryFeePct } : {}),
    ...(cfg.foremanServiceId ? { foremanServiceId: cfg.foremanServiceId } : {}),
    getPurseBalance,
    reputation: new ReputationLedger(env.FOREMAN_REPUTATION_FILE ?? './data/reputation.json'),
  };

  const upload: UploadFn = async (fileName, text) => {
    const key = await client.uploadFile(fileName, Buffer.from(text, 'utf8'));
    return client.getDownloadURL(key);
  };

  const handler = createDossierHandler(
    (input) => orchestrate(deps, input),
    {
      budgetUsdc: cfg.budgetUsdc,
      foremanSlaSec: cfg.foremanSlaSec,
      profitPct: cfg.profitPct,
      ...(cfg.maxWorkerSlaSec !== undefined ? { maxWorkerSlaSec: cfg.maxWorkerSlaSec } : {}),
    },
    upload,
  );

  const handle = await serve(client, handler, console, stream);
  const discovery = croo ? `Registry + CROO store (${cfg.crooPublicApiUrl})` : 'Registry only';
  console.info(
    `Foreman is live (budget ${cfg.budgetUsdc} USDC/order, SLA ${cfg.foremanSlaSec}s, discovery: ${discovery}), awaiting dossier orders`,
  );

  process.on('SIGINT', () => {
    handle.stop();
    process.exit(0);
  });
}

main().catch((err: unknown) => {
  console.error('Foreman failed to start:', err);
  process.exitCode = 1;
});
