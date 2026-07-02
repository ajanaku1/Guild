import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isServiceEntry, type ServiceEntry } from '@guild/shared';

/** Pluggable persistence so the store can run against disk in prod and memory in tests. */
export interface StorageBackend {
  read(): Promise<string | null>;
  write(data: string): Promise<void>;
}

/** In-memory backend for tests; optionally seeded with a raw payload. */
export class MemoryBackend implements StorageBackend {
  private data: string | null;
  constructor(initial: string | null = null) {
    this.data = initial;
  }
  async read(): Promise<string | null> {
    return this.data;
  }
  async write(data: string): Promise<void> {
    this.data = data;
  }
}

/** JSON-file backend; a missing file reads as empty rather than throwing. */
export class FileBackend implements StorageBackend {
  constructor(private readonly path: string) {}
  async read(): Promise<string | null> {
    try {
      return await readFile(this.path, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }
  async write(data: string): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, data, 'utf8');
  }
}

/**
 * Registry of service entries keyed by serviceId. Held in memory for fast
 * discovery, write-through to a backend on `save()`. A corrupt backend payload
 * is ignored so the service still boots.
 */
export class ServiceStore {
  private readonly entries = new Map<string, ServiceEntry>();
  constructor(private readonly backend: StorageBackend) {}

  async load(): Promise<void> {
    const raw = await this.backend.read();
    if (!raw) return;
    const parsed = safeParseEntries(raw);
    for (const entry of parsed) this.entries.set(entry.serviceId, entry);
  }

  async save(): Promise<void> {
    await this.backend.write(JSON.stringify(this.all(), null, 2));
  }

  upsert(entry: ServiceEntry): void {
    this.entries.set(entry.serviceId, entry);
  }

  get(serviceId: string): ServiceEntry | undefined {
    return this.entries.get(serviceId);
  }

  remove(serviceId: string): boolean {
    return this.entries.delete(serviceId);
  }

  all(): ServiceEntry[] {
    return [...this.entries.values()];
  }
}

/** Parse persisted JSON, keeping only well-formed entries; garbage is dropped, not trusted. */
function safeParseEntries(raw: string): ServiceEntry[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isServiceEntry) : [];
  } catch {
    return [];
  }
}
