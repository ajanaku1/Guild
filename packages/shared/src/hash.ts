import { keccak256, stringToHex, type Hex } from 'viem';

/**
 * Deliverable hash verification. CROO anchors `keccak256(deliverable)` on-chain
 * via CAPCore at deliverOrder; Notary recomputes it here and compares to the
 * anchored `contentHash`. Content is hashed as its UTF-8 bytes (CROO does not
 * document a byte-serialization beyond keccak256, so raw UTF-8 is the assumption).
 */

/** keccak256 of the UTF-8 bytes of `content`, as a 0x-prefixed lowercase hex string. */
export function computeContentHash(content: string): Hex {
  return keccak256(stringToHex(content));
}

/** Normalize a hash for comparison: strip 0x, lowercase. */
function normalize(hash: string): string {
  return hash.trim().replace(/^0x/i, '').toLowerCase();
}

/** True when two hashes are equal ignoring 0x-prefix and case. */
export function hashesMatch(a: string, b: string): boolean {
  return normalize(a) === normalize(b);
}

export interface HashVerification {
  match: boolean;
  computed: Hex;
  anchored: string;
}

/** Recompute the content hash and compare it to the on-chain-anchored value. */
export function verifyContentHash(content: string, anchored: string): HashVerification {
  const computed = computeContentHash(content);
  return { match: hashesMatch(computed, anchored), computed, anchored };
}
