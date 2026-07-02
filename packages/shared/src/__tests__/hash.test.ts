import { describe, it, expect } from 'vitest';
import { computeContentHash, hashesMatch, verifyContentHash } from '../hash.js';

// Known keccak256 vectors (UTF-8 bytes).
const KECCAK_EMPTY = '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470';
const KECCAK_ABC = '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45';

describe('computeContentHash', () => {
  it('computes keccak256 of the UTF-8 content (known vectors)', () => {
    expect(computeContentHash('')).toBe(KECCAK_EMPTY);
    expect(computeContentHash('abc')).toBe(KECCAK_ABC);
  });

  it('is deterministic and sensitive to any change', () => {
    expect(computeContentHash('hello')).toBe(computeContentHash('hello'));
    expect(computeContentHash('hello')).not.toBe(computeContentHash('hello '));
  });
});

describe('hashesMatch', () => {
  it('compares case- and 0x-prefix-insensitively', () => {
    expect(hashesMatch(KECCAK_ABC, KECCAK_ABC.toUpperCase())).toBe(true);
    expect(hashesMatch(KECCAK_ABC, KECCAK_ABC.slice(2))).toBe(true);
    expect(hashesMatch(KECCAK_ABC, KECCAK_EMPTY)).toBe(false);
  });
});

describe('verifyContentHash', () => {
  it('confirms a matching anchor', () => {
    const res = verifyContentHash('abc', KECCAK_ABC);
    expect(res.match).toBe(true);
    expect(res.computed).toBe(KECCAK_ABC);
  });

  it('flags a tampered deliverable (recomputed hash != anchor)', () => {
    const res = verifyContentHash('abc tampered', KECCAK_ABC);
    expect(res.match).toBe(false);
    expect(res.computed).not.toBe(res.anchored);
  });
});
