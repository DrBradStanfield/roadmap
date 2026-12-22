import crypto from 'node:crypto';

// Length mismatches return immediately. Neither length may be secret.
export function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
