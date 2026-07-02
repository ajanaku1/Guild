/**
 * Guild end-to-end demo — runs fully offline (no CROO credentials, no network).
 *
 *   pnpm demo
 *
 * It exercises the REAL Registry (discovery + reverse auction), the REAL Notary
 * verification pipeline (keccak256 hash gate + adversarial critique), and the
 * REAL Foreman orchestration (plan → discover → subcontract → verify →
 * synthesize). Only the CROO `hire` transport and the LLM are stubbed, so the
 * whole coordination logic is demonstrated deterministically.
 */
import { AddressInfo } from 'node:net';
import { ServiceStore, MemoryBackend, createRouter, startServer } from '@guild/registry';
import { orchestrate, renderDossier, type OrchestrateDeps } from '@guild/foreman';
import { verifyDeliverable } from '@guild/notary';
import { computeContentHash, RegistryClient, type HireResult, type LlmClient, type ServiceRegistration } from '@guild/shared';

const NOTARY_SERVICE_ID = 'svc_notary';

const CREW: ServiceRegistration[] = [
  { serviceId: 'svc_research', agentId: 'agent_research', name: 'Token Research', description: 'Fundamentals + holders', tags: ['research', 'defi'], price: '0.10', slaSec: 600, deliverableType: 'text' },
  { serviceId: 'svc_audit', agentId: 'agent_audit', name: 'Contract Audit', description: 'Solidity scan', tags: ['audit', 'security'], price: '0.12', slaSec: 700, deliverableType: 'text' },
  { serviceId: 'svc_sentiment', agentId: 'agent_sentiment', name: 'Sentiment Brief', description: 'Social + news', tags: ['sentiment'], price: '0.08', slaSec: 500, deliverableType: 'text' },
  { serviceId: NOTARY_SERVICE_ID, agentId: 'agent_notary', name: 'Notary', description: 'Deliverable verification', tags: ['verification'], price: '0.15', slaSec: 600, deliverableType: 'text' },
];

const WORKER_OUTPUT: Record<string, string> = {
  svc_research: '{"holders":18234,"circulatingSupply":"1B","topHolderPct":4.2}',
  svc_audit: '{"critical":0,"high":1,"note":"unchecked return in claim()"}',
  svc_sentiment: '{"score":72,"trend":"rising","sources":3}',
};

/** Offline LLM: routes by the caller's system prompt to canned plan/verdict/summary. */
function scriptedLlm(): LlmClient {
  return {
    complete: async (_prompt, opts) => {
      const system = opts?.system ?? '';
      if (system.includes('decomposing')) {
        return JSON.stringify({
          subtasks: [
            { description: 'Token fundamentals', tags: ['research'], spec: 'holders, supply, concentration' },
            { description: 'Contract audit', tags: ['audit'], spec: 'severity-ranked findings' },
            { description: 'Market sentiment', tags: ['sentiment'], spec: 'score + trend + sources' },
          ],
        });
      }
      if (system.includes('adversarial')) return JSON.stringify({ refuted: false, confidence: 0.88, findings: [] });
      return 'Token XYZ shows healthy holder distribution, one medium audit finding, and rising sentiment. Recommend proceed with the noted audit caveat.';
    },
  };
}

let txSeq = 0;
const nextTx = (prefix: string): string => `0x${prefix}${(++txSeq).toString().padStart(4, '0')}`;

/** Stubbed CROO transport: workers return canned output; Notary runs the REAL verify pipeline. */
function makeHire(llm: LlmClient): OrchestrateDeps['hire'] {
  return async (serviceId, requirements) => {
    if (serviceId === NOTARY_SERVICE_ID) {
      const { deliverable, spec, deliverable_hash } = JSON.parse(requirements) as { deliverable: string; spec: string; deliverable_hash: string };
      const verdict = await verifyDeliverable({ deliverable, spec, deliverableHash: deliverable_hash }, { llm });
      return delivery(JSON.stringify(verdict), nextTx('notary'));
    }
    const output = WORKER_OUTPUT[serviceId] ?? `result for ${serviceId}`;
    return delivery(output, nextTx('worker'));
  };
}

function delivery(text: string, payTxHash: string): HireResult {
  return { orderId: nextTx('order'), deliverableText: text, contentHash: computeContentHash(text), payTxHash };
}

async function main(): Promise<void> {
  const store = new ServiceStore(new MemoryBackend());
  await store.load();
  const server = await startServer(createRouter(store), 0);
  const { port } = server.address() as AddressInfo;
  const registry = new RegistryClient(`http://127.0.0.1:${port}`);

  console.log('━━ 1. Agents self-register into the Guild Registry ━━');
  for (const s of CREW) {
    await registry.register(s);
    console.log(`   ${s.serviceId.padEnd(14)} ${s.tags.join(', ')}  ${s.price} USDC / ${s.slaSec}s`);
  }

  const llm = scriptedLlm();
  const deps: OrchestrateDeps = {
    registry: { discover: (q) => registry.discover(q) },
    hire: makeHire(llm),
    llm,
    notaryServiceId: NOTARY_SERVICE_ID,
    notaryPriceUsdc: '0.15',
    getPurseBalance: async () => '100.00',
  };

  console.log('\n━━ 2. Foreman runs the full journey (plan → discover → hire → verify → synthesize) ━━');
  const dossier = await orchestrate(deps, { goal: 'Assess token XYZ for an investment memo', budgetUsdc: '1.00', foremanSlaSec: 3600 });

  console.log(`   hired ${dossier.findings.length} unique agents · verified via Notary · spent ${dossier.totalSpentUsdc} USDC · ${dossier.receipts.length} receipts\n`);
  console.log(renderDossier(dossier));

  console.log('━━ 3. Notary tamper check (deterministic hash gate) ━━');
  const tampered = await verifyDeliverable(
    { deliverable: '{"holders":18234}', spec: 'holders', deliverableHash: computeContentHash('{"holders":99999}') },
    { llm },
  );
  console.log(`   tampered deliverable → verdict: ${tampered.verdict} (hashMatch=${tampered.hashMatch}) ✓ caught without asking the LLM`);

  server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
