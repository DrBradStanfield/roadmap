import { APPLE_HEALTH_FILE_NAME } from './adapter';
import { eraseLater, readErase } from './erase-identity';
import { isCalendarDay } from './measurement-history';
import { MAX_COUNTER } from './merge';
import { isObject, SchemaTooNewError } from './migrate';
import { cmpStr, stampInstant } from './record-time';
import { stableStringify } from './roadmap-file';
import type { DocumentSpec, SyncContext } from './sync-manager';
import * as z from './zod';

const counter = z.int().check(z.nonnegative());
const positive = z.int().check(z.positive());
const text = z.string().check(z.minLength(1));
const instant = z.iso.datetime({ offset: true }).check(z.refine(s => Number.isFinite(stampInstant(s))));
const sleep = z.object({
  asleep: counter,
  inBed: z.optional(counter),
  core: z.optional(counter),
  deep: z.optional(counter),
  rem: z.optional(counter),
  awake: z.optional(counter),
  start: instant,
  end: instant,
}).check(z.refine(s => stampInstant(s.end) >= stampInstant(s.start)));

const value = z.number().check(z.nonnegative());
const measures = { restingHeartRate: value, vo2Max: value, steps: value, sleep };
type Measure = keyof typeof measures;
const keys = Object.keys(measures) as Measure[];
const day = z.object({
  g: positive,
  w: text,
  n: positive,
  inherited: z.optional(z.literal(true)),
  at: instant,
  restingHeartRate: z.catch(z.optional(value), undefined),
  vo2Max: z.catch(z.optional(value), undefined),
  steps: z.catch(z.optional(value), undefined),
  sleep: z.catch(z.optional(sleep), undefined),
});
type Values = { restingHeartRate?: number; vo2Max?: number; steps?: number; sleep?: z.infer<typeof sleep> };
type Day = Omit<z.infer<typeof day>, Measure> & Values;
type Days = Record<string, Day>;

const sharing = z.object({
  on: z.boolean(),
  generation: counter,
  floor: counter,
  writer: z.nullable(text),
  from: z.nullable(z.iso.date()),
}).check(z.refine(s => s.floor <= s.generation && (s.on
  ? s.writer !== null && s.generation > s.floor
  : s.writer === null && s.floor === s.generation)));

const schema = z.object({
  schemaVersion: z.literal(1),
  meta: z.object({ lamport: counter, eraseEpoch: counter, erasedAt: z.nullable(z.string()) }),
  sharing,
  days: z.record(z.string(), z.catch(z.optional(day), undefined)),
});

export interface AppleHealthFile {
  schemaVersion: 1;
  meta: z.infer<typeof schema>['meta'];
  sharing: z.infer<typeof sharing>;
  days: Days;
}

function identity({ meta }: AppleHealthFile): string {
  return JSON.stringify([meta.eraseEpoch, meta.erasedAt]);
}

export function emptied(record: string, _ctx?: SyncContext): AppleHealthFile {
  const erase = readErase(record);
  if (!erase || !counter.safeParse(erase[0]).success) throw new Error('Invalid record erase identity');
  const [eraseEpoch, erasedAt] = erase;
  return {
    schemaVersion: 1,
    meta: { lamport: 0, eraseEpoch, erasedAt },
    sharing: { on: false, generation: 0, floor: 0, writer: null, from: null },
    days: {},
  };
}

export function migrate(raw: unknown, ctx: SyncContext): AppleHealthFile {
  if (isObject(raw) && typeof raw.schemaVersion === 'number' && raw.schemaVersion > 1) {
    throw new SchemaTooNewError(raw.schemaVersion, 1);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return emptied('[0,null]', ctx);
  const file = parsed.data;
  const days: Days = {};
  for (const [key, entry] of Object.entries(file.days)) {
    if (!entry || !isCalendarDay(key) || entry.g <= file.sharing.floor || entry.g > file.sharing.generation) continue;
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
  return a.g - b.g || cmpStr(a.w, b.w) || a.n - b.n || stampInstant(a.at) - stampInstant(b.at)
    || keys.filter(k => b[k] !== undefined).length - keys.filter(k => a[k] !== undefined).length
    || cmpStr(stableStringify(a), stableStringify(b));
}

export function merge(a: AppleHealthFile, b: AppleHealthFile, _ctx: SyncContext): AppleHealthFile {
  const lamport = Math.min(MAX_COUNTER, Math.max(a.meta.lamport, b.meta.lamport) + 1);
  if (identity(a) !== identity(b)) {
    const newer = eraseLater(identity(a), identity(b)) ? a : b;
    return { ...newer, meta: { ...newer.meta, lamport } };
  }
  const meta = { ...a.meta, lamport };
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
  return { ...file, sharing: sharing.parse({ on: true, generation: generation + 1, floor, writer, from }) };
}

export function turnOn(file: AppleHealthFile, device: string, record: string): AppleHealthFile {
  if (eraseLater(identity(file), record)) throw new Error('Record is behind Apple Health');
  const base = identity(file) === record ? file : emptied(record);
  if (base.sharing.on) throw new Error('Apple Health is already on');
  return assignWriter(base, device, null);
}

export function takeOver(file: AppleHealthFile, device: string, today: string): AppleHealthFile {
  if (!file.sharing.on) throw new Error('Apple Health is off');
  const tomorrow = new Date(today + 'T00:00:00Z');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return assignWriter(file, device, tomorrow.toISOString().slice(0, 10));
}

export function turnOff(file: AppleHealthFile): AppleHealthFile {
  const generation = counter.parse(file.sharing.generation + 1);
  return {
    ...file,
    sharing: { on: false, generation, floor: generation, writer: null, from: null },
    days: {},
  };
}

export interface Readings {
  days?: Record<string, Values>;
  /** Only for a day with no sample left; a day whose total fell goes in `days`. */
  deleted?: readonly { day: string; measure: Measure }[];
}

function hasValue(entry: { [K in Measure]?: unknown }): boolean {
  return keys.some(k => entry[k] !== undefined);
}

function roundedSleep(input: unknown) {
  if (!isObject(input)) return input;
  return Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)
    .map(([k, v]) => [k, typeof v === 'number' && v >= 0 ? Math.round(v) : v]));
}

export function writeDays(file: AppleHealthFile, device: string, readings: Readings, now: string): AppleHealthFile | null {
  const { on, writer, from, generation } = file.sharing;
  if (!on || writer !== device || !instant.safeParse(now).success) return null;

  const protectedDay = (key: string) => {
    const saved = file.days[key];
    return from && key < from && saved && hasValue(saved) && (saved.g !== generation || saved.w !== writer || saved.inherited);
  };
  const changes = new Map<string, Values>();
  for (const [key, values] of Object.entries(readings.days ?? {})) {
    if (protectedDay(key) || !isObject(values)) continue;
    const patch: Values = {};
    for (const k of keys) {
      if (values[k] === undefined) continue;
      const input = k === 'sleep' ? roundedSleep(values[k]) : values[k];
      const parsed = measures[k].safeParse(input);
      if (parsed.success) Object.assign(patch, { [k]: parsed.data });
    }
    if (keys.some(k => patch[k] !== undefined)) changes.set(key, patch);
  }
  for (const { day, measure } of readings.deleted ?? []) {
    if (!keys.includes(measure)) continue;
    changes.set(day, { ...changes.get(day), [measure]: undefined });
  }

  let days: Days | undefined;
  for (const [key, patch] of changes) {
    if (!isCalendarDay(key)) continue;
    const saved = file.days[key];
    const next: Day = { ...saved, ...patch, g: generation, w: device, n: (saved?.n ?? 0) + 1, at: now };
    if (protectedDay(key)) next.inherited = true;
    else delete next.inherited;
    if (!Number.isSafeInteger(next.n)) continue;
    for (const k of keys) if (next[k] === undefined) delete next[k];
    if (saved && keys.every(k => stableStringify(saved[k]) === stableStringify(next[k]))) continue;
    days ??= { ...file.days };
    days[key] = next;
  }
  return days ? { ...file, days } : null;
}

export function readable(file: AppleHealthFile, record: string): { days: Days; stale: boolean } {
  const kept = identity(file);
  const days = file.sharing.on && kept === record
    ? Object.fromEntries(Object.entries(file.days).filter(([, entry]) => hasValue(entry)))
    : {};
  return { days, stale: eraseLater(record, kept) };
}

function lostWrite(expected: AppleHealthFile, parsed: AppleHealthFile): string | null {
  if (identity(expected) !== identity(parsed)) {
    return eraseLater(identity(parsed), identity(expected)) ? null : 'erase';
  }
  if (parsed.sharing.generation < expected.sharing.generation || parsed.sharing.floor < expected.sharing.floor)
    return 'sharing change';
  for (const [key, entry] of Object.entries(expected.days)) {
    if (entry.g <= parsed.sharing.floor) continue;
    const kept = parsed.days[key];
    if (!kept || compareDays(kept, entry) < 0) return 'day';
  }
  return null;
}

export const appleHealthSpec: DocumentSpec<AppleHealthFile> = {
  fileName: APPLE_HEALTH_FILE_NAME, verify: true, migrate, merge, lostWrite,
};

/** Every change goes through one of these, so each save attempt applies it to what the cloud holds now. */
function stepSpec(step: (file: AppleHealthFile) => AppleHealthFile): DocumentSpec<AppleHealthFile> {
  return { ...appleHealthSpec, merge: (local, base, ctx) => step(merge(local, base, ctx)) };
}

/** Never queue a turn-off for later: it would undo a newer yes. */
export const turnOffSpec = stepSpec(turnOff);

export function writeDaysSpec(device: string, readings: Readings, now: string): DocumentSpec<AppleHealthFile> {
  return stepSpec(file => writeDays(file, device, readings, now) ?? file);
}
