import { ServiceStore, FileBackend } from './store.js';
import { createRouter } from './router.js';
import { startServer } from './server.js';
import { liveSeed } from './seed.js';

const PORT = Number(process.env.REGISTRY_PORT ?? 4600);
const DATA_PATH = process.env.REGISTRY_DATA ?? './data/registry.json';

/** Boot the Guild Registry: load the store, apply the curated seed, serve HTTP. */
async function main(): Promise<void> {
  const store = new ServiceStore(new FileBackend(DATA_PATH));
  await store.load();

  // Seed only services not already registered, so self-registrations win.
  // Persist only when the seed actually added something, so a normal boot never
  // rewrites (and risks clobbering) an existing data file.
  let added = 0;
  for (const entry of liveSeed()) {
    if (!store.get(entry.serviceId)) {
      store.upsert(entry);
      added++;
    }
  }
  if (added > 0) await store.save();

  const router = createRouter(store);
  await startServer(router, PORT);
  console.info(`Guild Registry listening on :${PORT} (${store.all().length} services, data=${DATA_PATH})`);
}

main().catch((err: unknown) => {
  console.error('Registry failed to start:', err);
  process.exitCode = 1;
});
