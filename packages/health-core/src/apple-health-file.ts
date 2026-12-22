import { z } from 'zod';
import { MAX_COUNTER } from './merge';
import { isObject, SchemaTooNewError } from './migrate';
import { cmpStr, stampInstant } from './record-time';
import { stableStringify } from './roadmap-file';
import type { DocumentSpec, SyncContext } from './sync-manager';

const counter = z.int().nonnegative();
const instant = z.iso.datetime({ offset: true }).refine(s => Number.isFinite(stampInstant(s)));
const sleep = z.object({
  asleep: counter,
  inBed: counter.optional(),
  core: counter.optional(),
  deep: counter.optional(),
  rem: counter.optional(),
  awake: counter.optional(),
  start: instant,
  end: instant,
}).refine(s => stampInstant(s.end) >= stampInstant(s.start));

const value = z.number().nonnegative();
const measures = { restingHeartRate: value, vo2Max: value, steps: value, sleep };
type Measure = keyof typeof measures;
const keys = Object.keys(measures) as Measure[];
const day = z.object({
  g: counter.positive(),
  at: instant,
  restingHeartRate: value.optional().catch(undefined),
  vo2Max: value.optional().catch(undefined),
  steps: value.optional().catch(undefined),
  sleep: sleep.optional().catch(undefined),
});
type Day = z.infer<typeof day>;
type Values = Pick<Day, Measure>;
type Days = Record<string, Day>;

const sharing = z.object({
  on: z.boolean(),
  generation: counter,
  floor: counter,
  writer: z.string().min(1).nullable(),
  from: z.iso.date().nullable(),
}).refine(s => s.floor <= s.generation && (s.on
  ? s.writer !== null && s.generation > s.floor
  : s.writer === null && s.floor === s.generation));

const schema = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({ lamport: counter, eraseEpoch: counter }),
  sharing,
  days: z.record(z.string(), day.optional().catch(undefined)),
});

export interface AppleHealthFile {
  schemaVersion: 1;
  meta: { lamport: number; eraseEpoch: number };
  sharing: z.infer<typeof sharing>;
  days: Days;
}

function empty(eraseEpoch: number): AppleHealthFile {
  return {
    schemaVersion: 1,
    meta: { lamport: 0, eraseEpoch },
    sharing: { on: false, generation: 0, floor: 0, writer: null, from: null },
    days: {},
  };
}

export function emptied(recordEpoch: number, _ctx: SyncContext): AppleHealthFile {
  return empty(recordEpoch);
}

function validDay(key: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(key) && Number.isFinite(stampInstant(key));
}

export function migrate(raw: unknown, ctx: SyncContext): AppleHealthFile {
  if (raw == null) return emptied(0, ctx);
  if (isObject(raw) && typeof raw.schemaVersion === 'number' && raw.schemaVersion > 1) {
    throw new SchemaTooNewError(raw.schemaVersion, 1);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new Error('Invalid apple-health.json');
  const file = parsed.data;
  const days: Days = {};
  for (const [key, entry] of Object.entries(file.days)) {
    if (!entry || !validDay(key) || entry.g <= file.sharing.floor || entry.g > file.sharing.generation) continue;
    if (!hasValue(entry) && keys.some(k => k in entry)) continue;
    for (const k of keys) if (entry[k] === undefined) delete entry[k];
    days[key] = entry;
  }
  return { ...file, days };
}

type Sharing = AppleHealthFile['sharing'];

function compareSharing(a: Sharing, b: Sharing): number {
  return a.generation - b.generation || Number(b.on) - Number(a.on)
    || cmpStr(a.writer ?? '', b.writer ?? '') || cmpStr(a.from ?? '', b.from ?? '');
}

function compareDays(a: Day, b: Day): number {
  return a.g - b.g || stampInstant(a.at) - stampInstant(b.at)
    || keys.filter(k => b[k] !== undefined).length - keys.filter(k => a[k] !== undefined).length
    || cmpStr(stableStringify(a), stableStringify(b));
}

export function merge(a: AppleHealthFile, b: AppleHealthFile, _ctx: SyncContext): AppleHealthFile {
  const meta = {
    eraseEpoch: Math.max(a.meta.eraseEpoch, b.meta.eraseEpoch),
    lamport: Math.min(MAX_COUNTER, Math.max(a.meta.lamport, b.meta.lamport) + 1),
  };
  if (a.meta.eraseEpoch !== b.meta.eraseEpoch) {
    return { ...(a.meta.eraseEpoch > b.meta.eraseEpoch ? a : b), meta };
  }

  const winner = compareSharing(a.sharing, b.sharing) >= 0 ? a.sharing : b.sharing;
  const floor = Math.max(a.sharing.floor, b.sharing.floor);
  const days: Days = {};
  for (const source of [a.days, b.days]) {
    for (const [key, entry] of Object.entries(source)) {
      if (entry.g > floor && (!days[key] || compareDays(entry, days[key]) > 0)) days[key] = entry;
    }
  }
  return { schemaVersion: 1, meta, sharing: { ...winner, floor }, days };
}

function assignWriter(file: AppleHealthFile, writer: string, from: string | null): AppleHealthFile {
  const { generation, floor } = file.sharing;
  return { ...file, sharing: { on: true, generation: generation + 1, floor, writer, from } };
}

export function turnOn(file: AppleHealthFile, device: string, recordEpoch: number): AppleHealthFile {
  if (recordEpoch < file.meta.eraseEpoch) throw new Error('Record is behind Apple Health');
  const base = recordEpoch === file.meta.eraseEpoch ? file : empty(recordEpoch);
  return assignWriter(base, device, null);
}

export function takeOver(file: AppleHealthFile, device: string, today: string): AppleHealthFile {
  const tomorrow = new Date(today + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return assignWriter(file, device, tomorrow.toISOString().slice(0, 10));
}

export function turnOff(file: AppleHealthFile): AppleHealthFile {
  const generation = file.sharing.generation + 1;
  return {
    ...file,
    sharing: { on: false, generation, floor: generation, writer: null, from: null },
    days: {},
  };
}

export interface Readings {
  days?: Record<string, Values>;
  deleted?: readonly { day: string; measure: Measure }[];
}

function hasValue(entry: Day): boolean {
  return keys.some(k => entry[k] !== undefined);
}

export function writeDays(file: AppleHealthFile, device: string, readings: Readings, now: string): AppleHealthFile | null {
  const { on, writer, from, generation } = file.sharing;
  if (!on || writer !== device) return null;

  const changes = new Map<string, Values>();
  for (const [key, values] of Object.entries(readings.days ?? {})) {
    const present = keys.filter(k => values[k] !== undefined);
    if (present.length) changes.set(key, Object.fromEntries(present.map(k => [k, values[k]])));
  }
  for (const { day, measure } of readings.deleted ?? []) {
    changes.set(day, { ...changes.get(day), [measure]: undefined });
  }

  let days: Days | undefined;
  for (const [key, patch] of changes) {
    if (!validDay(key) || (from && key < from)) continue;
    const saved = file.days[key];
    const next = { ...saved, ...patch, g: generation, at: now };
    for (const k of keys) if (next[k] === undefined) delete next[k];
    if (saved && keys.every(k => stableStringify(saved[k]) === stableStringify(next[k]))) continue;
    days ??= { ...file.days };
    days[key] = next;
  }
  return days ? { ...file, days } : null;
}

export function readable(file: AppleHealthFile, recordEpoch: number): { days: Days; stale: boolean } {
  const { eraseEpoch } = file.meta;
  const days = file.sharing.on && eraseEpoch === recordEpoch
    ? Object.fromEntries(Object.entries(file.days).filter(([, entry]) => hasValue(entry)))
    : {};
  return { days, stale: eraseEpoch < recordEpoch };
}

export const appleHealthSpec: DocumentSpec<AppleHealthFile> = {
  fileName: 'apple-health.json', verify: true, migrate, merge,
};
