/**
 * Seed the running Guild Registry with real CROO services.
 *
 *   pnpm registry        # in one terminal (starts the discovery service)
 *   pnpm seed            # in another (this script)
 *
 * Reads registry-seed.json (gitignored, operator-maintained) and registers each
 * entry via the Registry's HTTP API. Because CROO discovery is human-gated (an
 * agent's SDK-key gets 401), the operator collects real serviceIds from the store
 * and lists them here; Foreman then discovers + hires them programmatically over
 * CAP. Entries whose serviceId starts with "REPLACE_" are skipped (fill them in).
 */
import { readFile } from 'node:fs/promises';
import { RegistryClient, type ServiceRegistration } from '@guild/shared';

const REGISTRY_URL = process.env.REGISTRY_URL ?? 'http://127.0.0.1:4600';
const SEED_FILE = process.env.REGISTRY_SEED_FILE ?? './registry-seed.json';

async function main(): Promise<void> {
  const raw = await readFile(SEED_FILE, 'utf8');
  const entries = JSON.parse(raw) as ServiceRegistration[];
  const registry = new RegistryClient(REGISTRY_URL);

  let registered = 0;
  let skipped = 0;
  for (const entry of entries) {
    if (!entry.serviceId || entry.serviceId.startsWith('REPLACE_')) {
      console.warn(`skip  ${entry.name ?? '(unnamed)'} — fill in a real serviceId`);
      skipped++;
      continue;
    }
    try {
      const saved = await registry.register(entry);
      console.log(`ok    ${saved.serviceId}  ${saved.tags.join(', ')}  ${saved.price} USDC / ${saved.slaSec}s`);
      registered++;
    } catch (err) {
      console.error(`fail  ${entry.serviceId} — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const health = await registry.health();
  console.log(`\nRegistered ${registered}, skipped ${skipped}. Registry now holds ${health.count} services.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
