/** Library surface of @guild/registry (importable without booting the server). */
export { ServiceStore, MemoryBackend, FileBackend, type StorageBackend } from './store.js';
export { createRouter, type Router, type RouteResponse } from './router.js';
export { startServer } from './server.js';
export { CURATED_SEED, liveSeed } from './seed.js';
