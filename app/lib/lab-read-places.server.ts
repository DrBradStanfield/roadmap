// One count per process for every lab upload, in bytes, from before its body is read until its read ends.
import { readBody } from './capped-body.server';
import type { IpKey } from './ip-key.server';
import { captureAllowListedWarning } from './sentry-allow-listed.server';

const MB = 1024 * 1024;
export const LAB_UPLOAD_LIMIT = 8;
export const LAB_BODY_CAP = 25 * MB;
// With the wait, a body's time stays inside the 300 s Node gives a whole request.
export const LAB_BODY_TIME = { idleMs: 30_000, totalMs: 240_000 };

// Gives the place back, or lowers its count to `keep` bytes.
type Release = (keep?: number) => void;
interface Waiting { address: IpKey; bytes: number; start: (release: Release | null) => void }

export function createReadPlaces({ machine = 250 * MB, perAddress = 150 * MB, waitMs = 25_000, waitingMax = 200, waitingPerAddress = 50 } = {}) {
  let held = 0;
  const byAddress = new Map<IpKey, number>();
  const active = new Set<Release>();
  const line: Waiting[] = [];
  const heldBy = (address: IpKey) => byAddress.get(address) ?? 0;

  function add(address: IpKey, bytes: number) {
    held += bytes;
    const total = heldBy(address) + bytes;
    if (total) byAddress.set(address, total); else byAddress.delete(address);
  }

  // Each address waits in its own order. The address that holds the least is next.
  // While the next upload has no room on the machine, the others wait too.
  function startNext() {
    while (active.size < LAB_UPLOAD_LIMIT) {
      const heads = new Map<IpKey, Waiting>();
      for (const w of line) if (!heads.has(w.address)) heads.set(w.address, w);
      let next: Waiting | undefined;
      for (const w of heads.values()) {
        if (heldBy(w.address) + w.bytes > perAddress) continue;
        if (!next || heldBy(w.address) < heldBy(next.address)) next = w;
      }
      if (!next || held + next.bytes > machine) return;
      const { address, bytes, start } = next;
      line.splice(line.indexOf(next), 1);
      add(address, bytes);
      let counted = bytes;
      const release: Release = (keep) => {
        if (keep === undefined) {
          if (!active.delete(release)) return;
        } else if (keep >= counted) return;
        add(address, (keep ?? 0) - counted);
        counted = keep ?? 0;
        startNext();
      };
      active.add(release);
      start(release);
    }
  }

  return {
    // Null when the wait runs out, the line or the address's share of it is full, or the caller goes away.
    take(address: IpKey, bytes: number, signal: AbortSignal): Promise<Release | null> {
      return new Promise((resolve) => {
        const leave = () => {
          const at = line.indexOf(waiting);
          if (at < 0) return;
          line.splice(at, 1);
          waiting.start(null);
          startNext();
        };
        const timer = setTimeout(leave, waitMs);
        const waiting: Waiting = { address, bytes, start(release) {
          clearTimeout(timer);
          signal.removeEventListener('abort', leave);
          resolve(release);
        } };
        line.push(waiting);
        if (signal.aborted) return leave();
        signal.addEventListener('abort', leave);
        startNext();
        if (line.length > waitingMax || line.filter((w) => w.address === address).length > waitingPerAddress) leave();
      });
    },
    held: () => held,
    waiting: () => line.length,
  };
}

export type ReadPlaces = ReturnType<typeof createReadPlaces>;
export const labReadPlaces = createReadPlaces();

export type LabRoute = 'lab-import-v2' | 'lab-read' | 'lab-import';
let noLengthWarned = false;

// Once per process, with the route's name only.
function warnNoLength(route: LabRoute): void {
  if (noLengthWarned) return;
  noLengthWarned = true;
  captureAllowListedWarning('Lab upload with no stated length', ['lab-upload-no-stated-length'], { tags: { route } });
}

// A result with a body holds its place until the caller releases it. Null means the body did not arrive whole.
export async function readLabBody(request: Request, address: IpKey, route: LabRoute, places: ReadPlaces = labReadPlaces) {
  const stated = request.headers.get('content-length');
  if (stated === null) warnNoLength(route);
  const bytes = stated && /^\d+$/.test(stated) ? Number(stated) : LAB_BODY_CAP;
  if (bytes > LAB_BODY_CAP) return 'too_large';
  const release = await places.take(address, bytes, request.signal);
  if (!release) return 'busy';
  // A body longer than it stated is too large.
  const body = await readBody(request, bytes, LAB_BODY_TIME);
  if (body === null || body === 'too_large') {
    release();
    return body;
  }
  release(body.byteLength);
  return { body, release };
}
