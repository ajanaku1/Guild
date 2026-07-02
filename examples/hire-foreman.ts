/**
 * Live buyer client — hires Foreman over CROO CAP and prints the dossier.
 *
 *   BUYER_SDK_KEY=croo_sk_... FOREMAN_SERVICE_ID=svc_... pnpm example:hire "Assess token XYZ"
 *
 * Requires a funded buyer agent (its own SDK key) and Foreman registered + LIVE.
 * This is the real end-to-end path: negotiate → pay → getDelivery over Base.
 */
import { loadAgentConfig, createClient, hire } from '@guild/shared';

async function main(): Promise<void> {
  const serviceId = process.env.FOREMAN_SERVICE_ID;
  if (!serviceId) throw new Error('set FOREMAN_SERVICE_ID to the Foreman service to hire');

  const client = createClient(loadAgentConfig('BUYER'));
  const goal = process.argv.slice(2).join(' ') || 'Assess token XYZ for an investment memo';
  const requirements = JSON.stringify({ goal, budget: process.env.BUYER_BUDGET ?? '0.60' });

  console.log(`Hiring Foreman (${serviceId}) for: ${goal}`);
  const result = await hire(client, { serviceId, requirements }, { timeoutMs: 3_600_000 });

  console.log(`\nPay tx: ${result.payTxHash}\nContent hash: ${result.contentHash}\n\n--- Dossier ---\n`);
  console.log(result.deliverableText);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
