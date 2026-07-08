import { describe, it, expect } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ReputationLedger, BLACKLIST_THRESHOLD } from '../reputation.js';

describe('ReputationLedger', () => {
  it('blacklists after BLACKLIST_THRESHOLD consecutive failures and never unlists', () => {
    const ledger = new ReputationLedger();
    for (let i = 1; i < BLACKLIST_THRESHOLD; i++) {
      expect(ledger.recordFailure('svc').blacklisted).toBe(false);
    }
    expect(ledger.recordFailure('svc').blacklisted).toBe(true);
    expect(ledger.isBlacklisted('svc')).toBe(true);

    ledger.recordSuccess('svc'); // a later success clears strikes but not the blacklist
    expect(ledger.isBlacklisted('svc')).toBe(true);
  });

  it('a success resets the consecutive strike count', () => {
    const ledger = new ReputationLedger();
    ledger.recordFailure('svc');
    ledger.recordFailure('svc');
    ledger.recordSuccess('svc');
    ledger.recordFailure('svc');
    expect(ledger.isBlacklisted('svc')).toBe(false); // 2 strikes, reset, 1 strike — never 3 in a row
    expect(ledger.warned()).toEqual(['svc']);
  });

  it('persists to disk and reloads across instances', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rep-')), 'reputation.json');
    const first = new ReputationLedger(file);
    for (let i = 0; i < BLACKLIST_THRESHOLD; i++) first.recordFailure('flaky');
    first.recordFailure('warned-once');

    const reloaded = new ReputationLedger(file);
    expect(reloaded.isBlacklisted('flaky')).toBe(true);
    expect(reloaded.warned()).toEqual(['warned-once']);
    expect(JSON.parse(readFileSync(file, 'utf8'))['flaky'].totalFailures).toBe(BLACKLIST_THRESHOLD);
  });
});
