import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/** Consecutive delivery failures before a service is blacklisted for good. */
export const BLACKLIST_THRESHOLD = 3;

/** One service's delivery track record as Foreman has experienced it. */
export interface ReputationRecord {
  consecutiveFailures: number;
  totalFailures: number;
  totalSuccesses: number;
  blacklisted: boolean;
  updatedAt: string;
}

/** What orchestrate needs from a reputation tracker (ledger or test fake). */
export interface ReputationTracker {
  isBlacklisted(serviceId: string): boolean;
  recordFailure(serviceId: string): ReputationRecord;
  recordSuccess(serviceId: string): void;
}

/**
 * Foreman's own delivery ledger over the agents it hires. A failed delivery
 * (timeout, rejection, expiry) is a strike; BLACKLIST_THRESHOLD consecutive
 * strikes blacklists the service permanently and Foreman never hires it again.
 * One success clears the strike count (but not the blacklist). Persisted as
 * JSON so reputation survives restarts; in-memory when no path is given.
 */
export class ReputationLedger implements ReputationTracker {
  private readonly records = new Map<string, ReputationRecord>();

  constructor(private readonly filePath?: string) {
    if (filePath) this.load(filePath);
  }

  isBlacklisted(serviceId: string): boolean {
    return this.records.get(serviceId)?.blacklisted ?? false;
  }

  /** Services with at least one active strike that are not (yet) blacklisted. */
  warned(): string[] {
    return [...this.records.entries()]
      .filter(([, r]) => r.consecutiveFailures > 0 && !r.blacklisted)
      .map(([serviceId]) => serviceId);
  }

  recordFailure(serviceId: string): ReputationRecord {
    const record = this.get(serviceId);
    record.consecutiveFailures += 1;
    record.totalFailures += 1;
    record.blacklisted = record.blacklisted || record.consecutiveFailures >= BLACKLIST_THRESHOLD;
    record.updatedAt = new Date().toISOString();
    this.save();
    return { ...record };
  }

  recordSuccess(serviceId: string): void {
    const record = this.get(serviceId);
    record.consecutiveFailures = 0;
    record.totalSuccesses += 1;
    record.updatedAt = new Date().toISOString();
    this.save();
  }

  private get(serviceId: string): ReputationRecord {
    let record = this.records.get(serviceId);
    if (!record) {
      record = { consecutiveFailures: 0, totalFailures: 0, totalSuccesses: 0, blacklisted: false, updatedAt: '' };
      this.records.set(serviceId, record);
    }
    return record;
  }

  private load(filePath: string): void {
    try {
      const raw = JSON.parse(readFileSync(filePath, 'utf8')) as Record<string, ReputationRecord>;
      for (const [serviceId, record] of Object.entries(raw)) this.records.set(serviceId, record);
    } catch {
      // first run or unreadable file: start with a clean ledger
    }
  }

  private save(): void {
    if (!this.filePath) return;
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      writeFileSync(this.filePath, JSON.stringify(Object.fromEntries(this.records), null, 2));
    } catch (err) {
      console.error('failed to persist reputation ledger:', err);
    }
  }
}
