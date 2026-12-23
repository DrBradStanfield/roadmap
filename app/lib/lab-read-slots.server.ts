// Per process on a 1 GB host. Each read can hold a 25 MB body for up to 90 s.

const MAX_READS_IN_FLIGHT = 10;
// The app sends at most five reads at once per verified key.
const MAX_READS_PER_KEY = 5;

export function createReadSlots(total = MAX_READS_IN_FLIGHT, perKey = MAX_READS_PER_KEY) {
  let inFlight = 0;
  const byKey = new Map<string, number>();
  const full = (keyId: string) => inFlight >= total || (byKey.get(keyId) ?? 0) >= perKey;
  return {
    // Check before reading the body. This reserves nothing.
    full,
    // Take after signature verification and before charging.
    // Release frees both slots only once. A null result holds neither.
    take(keyId: string): (() => void) | null {
      if (full(keyId)) return null;
      const n = byKey.get(keyId) ?? 0;
      inFlight++;
      byKey.set(keyId, n + 1);
      let done = false;
      return () => {
        if (done) return;
        done = true;
        inFlight--;
        const left = byKey.get(keyId)! - 1;
        if (left) byKey.set(keyId, left); else byKey.delete(keyId);
      };
    },
    inFlight: () => inFlight,
  };
}

export type ReadSlots = ReturnType<typeof createReadSlots>;
export const labReadSlots = createReadSlots();
