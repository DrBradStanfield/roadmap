// What the app's JavaScriptCore loads as `HealthEngine` (ios/architecture.md D2, D3): entry.ts's
// doors and values, each door the contract marks `envelope` answering `{ok: true, value}`, value the
// door's text, or the failure (contract.ts FAILURE, I-10), never a throw: a sync or settle door at
// once, a Promise door as what its Promise resolves, never a rejection. build-engine.mjs bundles it.
import { DOORS, type Door, type DoorName } from './contract';
import * as entry from './entry';
import { failureOf } from './failure';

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

/** A Promise door, answering the envelope as its Promise: a throw or a rejection is its failure,
 *  so the Promise never rejects (US-25 AC51). With the door's arity. */
export function answeringPromise(door: (...args: never[]) => Promise<string>) {
  const answered = function (this: unknown, ...args: never[]) {
    return new Promise<string>((resolve) => resolve(door.apply(this, args))).then((value) => ({ ok: true as const, value }), failureOf);
  };
  return Object.defineProperty(answered, 'length', { value: door.length });
}

/** HealthEngine as the app reads it. */
export const engine: Record<string, unknown> = { ...entry };
for (const [name, door] of Object.entries(DOORS) as [DoorName, Door][]) {
  if (!door.envelope) continue;
  engine[name] = door.kind === 'promise'
    ? answeringPromise(entry[name] as (...args: never[]) => Promise<string>)
    : answering(entry[name] as (...args: never[]) => string);
}
(globalThis as Record<string, unknown>).HealthEngine = engine;
