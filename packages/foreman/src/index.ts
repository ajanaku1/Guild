import {
  loadAgentConfig,
  createClient,
  loadLlmConfig,
  createLlm,
  RegistryClient,
  readUsdcBalance,
  serve,
  hire,
} from '@guild/shared';
import { orchestrate, type OrchestrateDeps, type HireFn } from './orchestrate.js';
import { createDossierHandler, type UploadFn } from './handler.js';
import { loadForemanConfig } from './config.js';

async function main(): Promise<void> {
  const env = process.env;
  const agentConfig = loadAgentConfig('FOREMAN', env);
  const cfg = loadForemanConfig(env);
  const client = createClient(agentConfig);
  const registry = new RegistryClient(cfg.registryUrl);
  const llm = createLlm(loadLlmConfig(env));

  const hireFn: HireFn = (serviceId, requirements, opts) => hire(client, { serviceId, requirements }, opts);
  const getPurseBalance = async (): Promise<string> =>
    cfg.walletAddress ? readUsdcBalance(agentConfig.rpcURL, cfg.walletAddress) : (env.FOREMAN_PURSE_USDC ?? '0');

  const deps: OrchestrateDeps = {
    registry: { discover: (query) => registry.discover(query) },
    hire: hireFn,
    llm,
    notaryServiceId: cfg.notaryServiceId,
    notaryPriceUsdc: cfg.notaryPriceUsdc,
    getPurseBalance,
  };

  const upload: UploadFn = async (fileName, text) => {
    const key = await client.uploadFile(fileName, Buffer.from(text, 'utf8'));
    return client.getDownloadURL(key);
  };

  const handler = createDossierHandler(
    (input) => orchestrate(deps, input),
    { budgetUsdc: cfg.budgetUsdc, foremanSlaSec: cfg.foremanSlaSec },
    upload,
  );

  const handle = await serve(client, handler);
  console.info(`Foreman is live (budget ${cfg.budgetUsdc} USDC/order, SLA ${cfg.foremanSlaSec}s), awaiting dossier orders`);

  process.on('SIGINT', () => {
    handle.stop();
    process.exit(0);
  });
}

main().catch((err: unknown) => {
  console.error('Foreman failed to start:', err);
  process.exitCode = 1;
});
