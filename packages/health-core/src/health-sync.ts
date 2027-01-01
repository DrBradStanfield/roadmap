import type { DeviceWrite } from './device-export';
import type { DeviceSample } from './device-import';

export type HealthOutcome =
  | { kind: 'notYet' | 'notAllowed' | 'waitingForUnlock' }
  | { kind: 'upToDate'; at: number } // Epoch milliseconds.
  | { kind: 'failed'; message: string };

export type HealthRun =
  | { kind: 'unavailable' | 'disconnected' | 'stopping' }
  | { kind: 'idle'; outcome: HealthOutcome }
  | { kind: 'running'; queued: boolean };

type PassEnd =
  | { kind: 'done'; outcome: HealthOutcome }
  | { kind: 'moved' | 'locked' }
  | { kind: 'failed'; message: string };

export type HealthEvent =
  | { type: 'trigger'; connected: boolean }
  | { type: 'passEnded'; end: PassEnd }
  | { type: 'gateClosed' }
  | { type: 'disconnect'; wasConnected: boolean }
  | { type: 'connectFailed'; message: string };

type HealthEffect = { type: 'pass' | 'wait' | 'release' };
type Step = { next: HealthRun; effects: HealthEffect[] };

function step(next: HealthRun, ...effects: HealthEffect[]): Step {
  return { next, effects };
}

export function passing(state: HealthRun): boolean {
  return state.kind === 'running' || state.kind === 'stopping';
}

export function healthRun(state: HealthRun, event: HealthEvent): Step {
  const stay = step(state);
  if (state.kind === 'unavailable') return stay;
  const pass = step({ kind: 'running', queued: false }, { type: 'pass' });
  const release = { type: 'release' } as const;
  const disconnected = { kind: 'disconnected' } as const;
  switch (event.type) {
    case 'trigger':
      if (state.kind === 'stopping' && !event.connected) return stay;
      if (passing(state)) return step({ kind: 'running', queued: true }, { type: 'wait' });
      return event.connected ? pass : step(disconnected);
    case 'passEnded':
      if (state.kind === 'stopping') return step(disconnected, release);
      if (state.kind !== 'running') return stay;
      switch (event.end.kind) {
        case 'done': return state.queued ? pass : step({ kind: 'idle', outcome: event.end.outcome }, release);
        case 'moved': return pass;
        case 'locked': return step({ kind: 'idle', outcome: { kind: 'waitingForUnlock' } }, release);
        case 'failed': return step({ kind: 'idle', outcome: event.end }, release);
      }
    case 'gateClosed':
      return passing(state) ? step(disconnected, release) : stay;
    case 'disconnect':
      if (!event.wasConnected) return stay;
      return passing(state) ? step({ kind: 'stopping' }) : step(disconnected);
    case 'connectFailed':
      return passing(state) ? stay : step({ kind: 'idle', outcome: { kind: 'failed', message: event.message } });
  }
}

export type EraseSeen = { source: string; epoch: number };
/** A record never erased has no epoch. */
type RecordErase = { source: string; epoch?: number | null };

export function eraseGate(connected: boolean, seen: EraseSeen | null, record: RecordErase): 'adopt' | 'keep' | 'disconnect' {
  if (seen?.source !== record.source) return 'adopt';
  if ((record.epoch ?? 0) <= seen.epoch) return 'keep';
  return connected ? 'disconnect' : 'adopt';
}

/** Ask only when `eraseGate` says adopt. */
export function adoptionClearsIncompleteMedicines(seen: EraseSeen | null, record: RecordErase): boolean {
  return seen?.source === record.source && (record.epoch ?? 0) > seen.epoch;
}

type Versions = Record<string, number>;
export type Owed = { ids: Versions; failedPays: number };

export function showsFooter(owed: Owed): boolean {
  return Object.keys(owed.ids).length > 0 && owed.failedPays >= 2;
}

function hasId(values: object, id: string): boolean {
  return Object.prototype.hasOwnProperty.call(values, id);
}

function newer(ids: Versions, additions: Versions): Versions {
  const merged = { ...ids, ...additions };
  for (const [id, version] of Object.entries(additions)) {
    if (hasId(ids, id)) merged[id] = Math.max(Number(ids[id]), version);
  }
  return merged;
}

export function owingWritten(owed: Owed, written: Versions): Owed {
  return { ids: newer(owed.ids, written), failedPays: 0 };
}

export function owing(owed: Owed, id: string, version: number): Owed {
  return { ids: newer(owed.ids, { [id]: version }), failedPays: Object.keys(owed.ids).length ? owed.failedPays : 0 };
}

export function paying(owed: Owed, deleted: Versions): Owed {
  const entries = Object.entries(owed.ids);
  const left = entries.filter(([id, version]) => deleted[id] !== version);
  return { ids: Object.fromEntries(left), failedPays: left.length && left.length === entries.length ? owed.failedPays + 1 : 0 };
}

type Deletion = { deleted: string[]; asked: string[] };

/**
 * Use the versions sent for deletion, then pay against the current list.
 * Keep the kind of every id still written or owed, also once its row has left the record.
 */
export function goneIds(sent: Versions, result: Deletion | null, kinds: Record<string, string | null>, allKinds: string[]): Versions {
  if (!result) return {};
  const askedAll = allKinds.every(kind => result.asked.includes(kind));
  return Object.fromEntries(Object.entries(sent).filter(([id]) => {
    const kind = hasId(kinds, id) ? kinds[id] : null;
    return result.deleted.includes(id) || (kind != null && allKinds.includes(kind) ? result.asked.includes(kind) : askedAll);
  }));
}

type Write = Pick<DeviceWrite, 'syncId' | 'version'> & { kind?: string | null };

export function writeDue(write: Write, written: Versions, owed: Owed, canWrite: boolean): boolean {
  const { syncId, version, kind } = write;
  return version > (hasId(written, syncId) ? Number(written[syncId]) : 0)
    && !hasId(owed.ids, syncId) && kind != null && canWrite;
}

export function landedSave(startGeneration: number, generation: number): 'written' | 'owed' {
  return startGeneration === generation ? 'written' : 'owed';
}

/**
 * Ask before the save. False: skip the save and keep no place.
 * True: move the place once the save has landed and the pass still holds.
 */
export function keepsPlace(hasPlace: boolean, kind: string, samples: Pick<DeviceSample, 'metricType' | 'pairId'>[]): boolean {
  if (hasPlace) return true;
  if (kind !== 'bloodPressure') return samples.length > 0;
  const systolic = new Set(samples.filter(s => s.metricType === 'systolic_bp').map(s => s.pairId));
  return samples.some(s => s.metricType === 'diastolic_bp' && s.pairId != null && systolic.has(s.pairId));
}

export function noAccess(kinds: { canWrite: boolean; hasPlace: boolean }[], labsHavePlace: boolean, medicinesHavePlace: boolean): boolean {
  return !kinds.some(k => k.canWrite || k.hasPlace) && !labsHavePlace && !medicinesHavePlace;
}
