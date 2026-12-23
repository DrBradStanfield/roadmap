import { DOORS, type Door, type DoorName } from './contract';
import * as entry from './entry';
import { failureOf } from './failure';

// Envelope doors must keep their arity and return failures instead of throwing.
// Promise doors must resolve even when the door throws or rejects.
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

export function answeringPromise(door: (...args: never[]) => Promise<string>) {
  const answered = function (this: unknown, ...args: never[]) {
    return new Promise<string>((resolve) => resolve(door.apply(this, args))).then((value) => ({ ok: true as const, value }), failureOf);
  };
  return Object.defineProperty(answered, 'length', { value: door.length });
}

export const engine: Record<string, unknown> = { ...entry };
for (const [name, door] of Object.entries(DOORS) as [DoorName, Door][]) {
  if (!door.envelope) continue;
  engine[name] = door.kind === 'promise'
    ? answeringPromise(entry[name] as (...args: never[]) => Promise<string>)
    : answering(entry[name] as (...args: never[]) => string);
}
(globalThis as Record<string, unknown>).HealthEngine = engine;
