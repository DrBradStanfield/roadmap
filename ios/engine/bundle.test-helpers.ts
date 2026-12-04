// A door called as the app calls it (bundle.ts, I-10), for tests: the failure as it comes, or the
// value parsed as JSON.
import { engine } from './bundle';

type Answer = { ok: true; value: string } | { ok: false; kind: string; reason: string; message: string; existingId?: string };

export function answered(name: string, ...args: unknown[]) {
  const answer = (engine[name] as (...a: unknown[]) => Answer)(...args);
  return answer.ok ? JSON.parse(answer.value) : answer;
}
