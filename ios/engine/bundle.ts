// What the app's JavaScriptCore loads as `HealthEngine` (ios/architecture.md D2, D3): entry.ts's
// doors and values, each door the contract marks `envelope` answering `{ok: true, value}`, value the
// door's text, or the failure (contract.ts FAILURE, I-10), never a throw. build-engine.mjs bundles it.
import { RecordShapeError } from '../../packages/health-core/src/migrate';
import { DOORS, type Door, type DoorName, type FAILURE } from './contract';
import * as entry from './entry';
import { Refusal } from './my-data';
import type * as z from '../../packages/health-core/src/zod';

type Failure = z.infer<typeof FAILURE>;

/** A door's failure. A Refusal is refused, its words for the person; JSON that does not parse or a
 *  record that is not a record's shape is failed invalid-record; anything else is failed
 *  engine-error. A fault's message is its exception text, for code only. */
export function failureOf(error: unknown): Failure {
  if (error instanceof Refusal) {
    return { kind: 'refused', ok: false, reason: error.reason, message: error.message, ...(error.existingId !== undefined && { existingId: error.existingId }) };
  }
  const reason = error instanceof SyntaxError || error instanceof RecordShapeError ? 'invalid-record' : 'engine-error';
  return { kind: 'failed', ok: false, reason, message: String(error) };
}

/** `door`, answering the envelope, with the door's arity (bridge.test.ts, EngineBridgeContractTests). */
export function answering(door: (...args: never[]) => string) {
  const answered = function (this: unknown, ...args: never[]) {
    try {
      return { ok: true as const, value: door.apply(this, args) };
    } catch (error) {
      return failureOf(error);
    }
  };
  return Object.defineProperty(answered, 'length', { value: door.length });
}

/** HealthEngine as the app reads it. */
export const engine: Record<string, unknown> = { ...entry };
for (const [name, door] of Object.entries(DOORS) as [DoorName, Door][]) {
  if (door.envelope) engine[name] = answering(entry[name] as (...args: never[]) => string);
}
(globalThis as Record<string, unknown>).HealthEngine = engine;
