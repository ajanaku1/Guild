import {
  loadAgentConfig,
  createClient,
  loadLlmConfig,
  createLlm,
  RegistryClient,
  serve,
  connectWebSocketWithRetry,
  type ServiceRegistration,
} from '@guild/shared';
import { createTavilySourceChecker } from './sources.js';
import { createVerifyHandler } from './handler.js';
import type { VerifyDeps } from './verify.js';

type Env = Record<string, string | undefined>;

/** Build Notary's Registry entry from env; null if we lack the CROO service identity. */
function notaryRegistration(env: Env): ServiceRegistration | null {
  const serviceId = env.NOTARY_SERVICE_ID;
  // agentId is optional for Guild Registry registration (serviceId is the discovery key).
  // Provide a sensible default so self-registration works even if the full CROO Agent ID
  // is not yet filled in .env. Real agentId from Dashboard should be set for production.
  const agentId = env.NOTARY_AGENT_ID || 'notary';
  if (!serviceId) return null;
  return {
    serviceId,
    agentId,
    name: 'Notary — Deliverable Verification',
    description: 'Independently verifies a deliverable against its spec: on-chain hash tamper-check, adversarial critique, and source cross-check.',
    tags: ['verification', 'audit', 'oracle'],
    price: env.NOTARY_PRICE ?? '0.15',
    slaSec: Number(env.NOTARY_SLA_SEC ?? 600),
    deliverableType: 'text',
    requirementsType: 'text',
  };
}

/** Self-register into the Guild Registry so Foreman can discover Notary. */
async function selfRegister(env: Env): Promise<void> {
  const registration = notaryRegistration(env);
  if (!env.REGISTRY_URL || !registration) {
    console.warn('skipping Registry self-registration (set REGISTRY_URL, NOTARY_SERVICE_ID, NOTARY_AGENT_ID)');
    return;
  }
  try {
    const entry = await new RegistryClient(env.REGISTRY_URL).register(registration);
    console.info(`registered ${entry.serviceId} in the Guild Registry`);
  } catch (err) {
    // Registration is best-effort: a Registry outage must not stop Notary serving.
    console.warn('Guild Registry self-registration failed (continuing to serve):', err);
  }
}

async function main(): Promise<void> {
  const env = process.env;
  const client = createClient(loadAgentConfig('NOTARY', env));
  const deps: VerifyDeps = { llm: createLlm(loadLlmConfig(env)) };
  if (env.TAVILY_API_KEY) deps.checkSources = createTavilySourceChecker(env.TAVILY_API_KEY);

  await selfRegister(env);
  const stream = await connectWebSocketWithRetry(client);
  const handle = await serve(client, createVerifyHandler(deps), console, stream);
  console.info('Notary is live, awaiting verify-deliverable orders');

  process.on('SIGINT', () => {
    handle.stop();
    process.exit(0);
  });
}

main().catch((err: unknown) => {
  console.error('Notary failed to start:', err);
  process.exitCode = 1;
});
