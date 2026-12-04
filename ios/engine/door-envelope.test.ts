// US-25 AC49 (I-10 step 2): the reads and edits answer one failure envelope, as the app loads them
// (bundle.ts): {ok: true, value} with value the door's text, byte for byte, or the failure; never a
// throw. And the hashed bridge file holds each contract door's wire, so a wire change moves the id.
// US-25 AC50 (I-10 step 3): the shared upload's five sync doors answer it too, a refusal in its words.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import { bundleEngine } from '../scripts/build-engine.mjs';
import { afterAll, describe, expect, it } from 'vitest';
import { DOORS, FAILURE, type Door } from './contract';
import * as entry from './entry';
import { answering, engine, failureOf, UNREADABLE_ERROR } from './bundle';
import { hashedShape, hashedTypes, wireType, type Named } from './contract-json';
import * as z from '../../packages/health-core/src/zod';
import { Refusal } from './my-data';

const NOW = '2026-10-21T08:00:00.000Z';
const SAMPLE = readFileSync(join(__dirname, '../../docs/examples/health-roadmap.sample.json'), 'utf8');
const plan = entry.planJson(SAMPLE, NOW, 'phone');
const UPLOAD_CHOOSING = JSON.stringify({ phase: 'choosing', platform: 'phone', run: 0 });
/** One call of every envelope door, on the sample record where it takes one. */
const CALLS: Record<string, unknown[]> = {
  applyEditJson: [SAMPLE, JSON.stringify({ kind: 'units', unitSystem: 'conventional' }), NOW, 'phone', '{}'],
  chatContextJson: [SAMPLE, NOW, 'phone'],
  chatEditsJson: [SAMPLE, '[]', NOW, 'phone', '2026-10-21', '{}'],
  cloudHidden: [],
  cloudVisible: [],
  healthWritesJson: [SAMPLE, NOW, 'phone'],
  historyJson: [SAMPLE, 'ldl', NOW, 'phone', '{}'],
  mergeJson: [SAMPLE, SAMPLE, NOW, 'phone'],
  newRecordJson: [NOW, 'phone', 'en-NZ', 'Pacific/Auckland'],
  numberJson: ['٣٫٥'],
  convertJson: ['height', 178, 'si', 'conventional'],
  planJson: [SAMPLE, NOW, 'phone', '{}'],
  remindersJson: [SAMPLE, NOW, 'phone'],
  screenJson: [SAMPLE, NOW, 'phone', '{}'],
  sectionsJson: [plan],
  fileNamesJson: [JSON.stringify([{ name: 'a.pdf' }, { zip: 'b.zip', path: 'c/d.pdf' }])],
  labSearchJson: ['ferr'],
  bpSysAdvance: ['120', ''],
  uploadVerdictsJson: [JSON.stringify({ files: [{ name: 'a.pdf', bytes: 1 }] })],
  cloudOnline: [],
  phoneUnitSystem: ['en-US', 'America/New_York', 'ussystem', 'ussystem'],
  uploadStartJson: ['phone'],
  uploadStepJson: [UPLOAD_CHOOSING, JSON.stringify({ type: 'picked', files: [{ id: 'f1', name: 'a.pdf', bytes: 1, kind: 'file' }], needsConsent: false, now: NOW }), '', 'phone'],
  uploadViewJson: [UPLOAD_CHOOSING, '', NOW, false, 'phone'],
  uploadSavePlanJson: [UPLOAD_CHOOSING, '', NOW, false, 'phone'],
  uploadUsageJson: [UPLOAD_CHOOSING],
};
/** screenJson's text with its timing left out, which differs call to call. */
const untimed = (text: string) => JSON.stringify(JSON.parse(text, (key, value) => (key === 'ms' ? undefined : value)));
const call = (door: unknown, args: unknown[]) => (door as (...a: unknown[]) => unknown)(...args);

describe('US-25 AC49: the reads and edits answer one failure shape (I-10)', () => {
  const enveloped = (Object.entries(DOORS) as [string, Door][]).filter(([, door]) => door.envelope).map(([name]) => name);

  it('every sync door but settledJson answers the envelope', () => {
    const sync = (Object.entries(DOORS) as [string, Door][]).filter(([, door]) => door.kind === 'sync').map(([name]) => name);
    expect(sync.filter((name) => !enveloped.includes(name))).toEqual(['settledJson']);
    // cloudEdit refuses with no cloud open: the refusal test below.
    expect([...Object.keys(CALLS), 'cloudEdit'].sort()).toEqual([...enveloped].sort());
  });

  it('answers {ok: true, value}, the value the plain door\'s text byte for byte', () => {
    for (const [name, args] of Object.entries(CALLS)) {
      const answer = call(engine[name], args) as { ok: boolean; value: string };
      expect(answer.ok, name).toBe(true);
      expect(Object.keys(answer).sort(), name).toEqual(['ok', 'value']);
      expect(typeof answer.value, name).toBe('string');
      const plain = call((entry as Record<string, unknown>)[name], args) as string;
      const same = name === 'screenJson' ? untimed : (text: string) => text;
      expect(same(answer.value), name).toBe(same(plain));
    }
  });

  it('a refused edit is the refused failure, its words and the row holding the day, never an outcome', () => {
    const weighed = JSON.parse(entry.applyEditJson(SAMPLE, JSON.stringify({ kind: 'add', metric: 'weight', value: 80, day: '2026-10-20' }), NOW, 'phone')).record as string;
    const held = JSON.parse(weighed).measurements.find((m: { recordedAt: string; metricType: string }) => m.metricType === 'weight' && m.recordedAt.startsWith('2026-10-20'));
    const answer = call(engine.applyEditJson, [weighed, JSON.stringify({ kind: 'add', metric: 'weight', value: 81, day: '2026-10-20' }), NOW, 'phone']);
    expect(FAILURE.parse(answer)).toEqual({ kind: 'refused', ok: false, reason: 'slot-occupied', message: 'weight already has a value on 2026-10-20', existingId: held.id });
    expect(call(engine.cloudEdit, [JSON.stringify({ kind: 'units', unitSystem: 'si' }), 'e', 'si', NOW]))
      .toEqual({ kind: 'refused', ok: false, reason: 'not-open', message: 'The cloud record is not open.' });
  });

  it('a record that is not one: refused in its words, or failed invalid-record; any other fault failed engine-error', () => {
    expect(call(engine.screenJson, ['[]', NOW, 'phone'])).toEqual({ kind: 'refused', ok: false, reason: 'invalid-record', message: 'This file is not a health record.' });
    expect(call(engine.planJson, [JSON.stringify({ ...JSON.parse(SAMPLE), schemaVersion: 999 }), NOW, 'phone']))
      .toEqual({ kind: 'refused', ok: false, reason: 'record-too-new', message: 'A newer version of this app wrote this record. Update the app to open it.' });
    expect(call(engine.historyJson, ['not json', 'ldl', NOW, 'phone'])).toMatchObject({ kind: 'failed', ok: false, reason: 'invalid-record', message: expect.stringMatching(/^SyntaxError: /) });
    expect(call(engine.screenJson, [JSON.stringify({ ...JSON.parse(SAMPLE), measurements: 'x' }), NOW, 'phone']))
      .toEqual({ kind: 'failed', ok: false, reason: 'invalid-record', message: 'RecordShapeError: Not a health-roadmap.json — its measurements is not a list' });
    // A call of the wrong type (checkArgs) never echoes the value.
    expect(call(engine.planJson, [42, NOW, 'phone'])).toEqual({ kind: 'failed', ok: false, reason: 'engine-error', message: "TypeError: planJson: recordJson is not the contract's type" });
  });

  it('US-25 AC50: an upload door\'s refusal is refused, in the door\'s own words; a call of the wrong type is failed', () => {
    const refusal = (reason: string, message: string) => ({ kind: 'refused', ok: false, reason, message });
    expect(call(engine.uploadStartJson, ['android'])).toEqual(refusal('invalid-platform', 'The upload was started for an unknown device.'));
    expect(call(engine.uploadStepJson, ['{', '{"type":"stop"}', '', 'phone'])).toEqual(refusal('invalid-state', 'The upload could not be read.'));
    expect(call(engine.uploadStepJson, [UPLOAD_CHOOSING, '{"type":"teleport"}', '', 'phone'])).toEqual(refusal('invalid-event', 'The upload step could not be read.'));
    expect(call(engine.uploadViewJson, [UPLOAD_CHOOSING, '[1]', NOW, false, 'phone'])).toEqual(refusal('invalid-record', 'Your record could not be read.'));
    expect(call(engine.uploadSavePlanJson, [UPLOAD_CHOOSING, JSON.stringify({ ...JSON.parse(SAMPLE), schemaVersion: 999 }), NOW, false, 'phone']))
      .toEqual(refusal('record-too-new', 'A newer version of this app wrote this record. Update the app to open it.'));
    expect(call(engine.uploadUsageJson, ['null'])).toEqual(refusal('invalid-state', 'The upload could not be read.'));
    expect(call(engine.uploadUsageJson, [42])).toEqual({ kind: 'failed', ok: false, reason: 'engine-error', message: "TypeError: uploadUsageJson: stateJson is not the contract's type" });
  });

  it('only a sync door answers the envelope (a Promise or settle door has its own shape until its step)', () => {
    for (const [name, door] of Object.entries(DOORS) as [string, Door][]) if (door.envelope) expect(door.kind, name).toBe('sync');
  });

  it('failureOf: a Refusal keeps its reason, words and row; a thrown non-Error is still a failure; it never throws', () => {
    expect(failureOf(new Refusal('slot-occupied', 'Taken.', 'r1'))).toEqual({ kind: 'refused', ok: false, reason: 'slot-occupied', message: 'Taken.', existingId: 'r1' });
    expect(failureOf('superseded')).toEqual({ kind: 'failed', ok: false, reason: 'engine-error', message: 'superseded' });
    const unreadable = { kind: 'failed', ok: false, reason: 'engine-error', message: UNREADABLE_ERROR };
    expect(failureOf(Object.create(null))).toEqual(unreadable);
    expect(failureOf({ toString() { throw new Error('no words'); } })).toEqual(unreadable);
    const thrower = answering((() => { throw Object.create(null); }) as (...args: never[]) => string);
    expect(thrower()).toEqual(unreadable);
    const door = answering(function (a: string, b?: string) { return `${a}${b ?? ''}`; } as (...args: never[]) => string);
    expect(door.length).toBe(2);
  });

  it('the hashed file holds each contract door\'s wire and its answers\' types, an open list without its values', () => {
    const contract = JSON.parse(readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8')) as {
      doors: Record<string, { wire: { kind: string; envelope?: true; args: { name: string; type: string }[]; result?: { ref: string } } }>;
      types: Record<string, { type: string; open?: true; values?: string[]; fields?: { name: string }[] }>;
    };
    for (const [name, door] of (Object.entries(DOORS) as [string, Door][]).filter(([, d]) => !d.optionalDoor)) {
      expect(contract.doors[name].wire.kind, name).toBe(door.kind);
      expect(contract.doors[name].wire.envelope, name).toBe(door.envelope);
      expect(contract.doors[name].wire.args.map((a) => a.name), name).toEqual(door.args.map(([arg]) => arg));
    }
    expect(contract.doors.applyEditJson.wire.result).toEqual({ type: 'ref', ref: 'EditOutcome' });
    // Required fields only: the optional ones are frozen in bridge-optional.json (bridge.test.ts).
    expect(contract.types.EditOutcome.fields?.map((f) => f.name)).toEqual(['ok']);
    for (const list of ['RefusalReason', 'CloudReason', 'FailedReason']) expect(contract.types[list], list).toEqual({ type: 'enum', open: true });
    expect(Object.keys(contract.types)).not.toContain('EngineEdit');
  });

  it('an optional answer field keeps the bridge id; a required field added or retyped moves it', () => {
    const hashed = (fields: z.core.$ZodShape, id: string) => {
      const named = new Map<string, Named>();
      wireType(z.object(fields).check(z.meta({ id })), named);
      return JSON.stringify(hashedShape(named.get(id)!));
    };
    const base = hashed({ ok: z.boolean(), record: z.optional(z.string()) }, 'ProbeBase');
    expect(hashed({ ok: z.boolean(), record: z.optional(z.string()), more: z.optional(z.int()) }, 'ProbeOptional')).toBe(base);
    expect(hashed({ ok: z.boolean(), record: z.optional(z.string()), more: z.int() }, 'ProbeRequired')).not.toBe(base);
    expect(hashed({ ok: z.string(), record: z.optional(z.string()) }, 'ProbeRetyped')).not.toBe(base);
    // A union's case too (the failure): an optional field added to a case keeps it.
    const failure = (more: z.core.$ZodShape, id: string) => {
      const named = new Map<string, Named>();
      wireType(z.discriminatedUnion('kind', [z.object({ kind: z.literal('a'), message: z.string(), ...more })]).check(z.meta({ id })), named);
      return JSON.stringify(hashedShape(named.get(id)!));
    };
    expect(failure({ hint: z.optional(z.string()) }, 'ProbeCaseOptional')).toBe(failure({}, 'ProbeCase'));
    expect(failure({ hint: z.string() }, 'ProbeCaseRequired')).not.toBe(failure({}, 'ProbeCaseBase'));
  });

  // Review F1: the types block holds every type an answer reaches, through optional fields too. So an
  // optional field keeps the id only when its type is a primitive or a type already hashed; one whose
  // type is a new named type moves it.
  it('an optional field of a new named type moves the bridge id; of a primitive or a hashed type, it does not', () => {
    const counts = z.object({ added: z.int() }).check(z.meta({ id: 'ProbeCounts' }));
    const types = (fields: z.core.$ZodShape, id: string) => {
      const named = new Map<string, Named>();
      wireType(z.object({ ok: z.boolean(), counts: z.optional(counts), ...fields }).check(z.meta({ id: 'ProbeAnswer' + id })), named);
      return hashedTypes(named).filter((line) => !line.includes('ProbeAnswer')).join('\n');
    };
    const base = types({}, 'Base');
    expect(types({ note: z.optional(z.string()) }, 'Primitive')).toBe(base);
    expect(types({ again: z.optional(counts) }, 'Hashed')).toBe(base);
    expect(types({ fresh: z.optional(z.object({ n: z.int() }).check(z.meta({ id: 'ProbeFresh' }))) }, 'NewType')).not.toBe(base);
  });

  // Review N1: the esbuild output, run as the app runs it, so instanceof holds after bundling.
  const built = mkdtempSync(join(tmpdir(), 'engine-'));
  afterAll(() => rmSync(built, { recursive: true, force: true }));
  it('the built bundle sets HealthEngine, and its envelope doors answer refused and failed', async () => {
    const out = join(built, 'health-engine.js');
    await bundleEngine(out, 1);
    const ctx = vm.createContext({ crypto: { randomUUID: () => '00000000-0000-4000-8000-000000000000' } });
    vm.runInContext(readFileSync(out, 'utf8'), ctx);
    const app = (ctx as unknown as { HealthEngine: Record<string, (...a: unknown[]) => { ok: boolean; value?: string } & Record<string, unknown>> }).HealthEngine;
    expect(typeof app.screenJson).toBe('function');
    const record = app.newRecordJson(NOW, 'phone', 'en-NZ', 'Pacific/Auckland').value!;
    expect(app.applyEditJson(record, '{"kind":"nope"}', NOW, 'phone')).toMatchObject({ kind: 'refused', ok: false, reason: 'invalid-edit' });
    expect(app.screenJson('[]', NOW, 'phone')).toMatchObject({ kind: 'refused', reason: 'invalid-record', message: 'This file is not a health record.' });
    expect(app.screenJson('not json', NOW, 'phone')).toMatchObject({ kind: 'failed', reason: 'invalid-record' });
    expect(app.screenJson(JSON.stringify({ ...JSON.parse(record), measurements: 'x' }), NOW, 'phone')).toMatchObject({ kind: 'failed', reason: 'invalid-record' });
    expect(app.convertJson('nope', 1, 'si', 'si')).toMatchObject({ kind: 'failed', reason: 'engine-error' });
    // US-25 AC50: the upload's doors, bundled: a state as the value, and a refusal in its words.
    expect(JSON.parse(app.uploadStartJson('phone').value!)).toEqual({ phase: 'choosing', platform: 'phone', run: 0 });
    expect(app.uploadStartJson('android')).toEqual({ kind: 'refused', ok: false, reason: 'invalid-platform', message: 'The upload was started for an unknown device.' });
    expect(app.uploadStepJson('{', '{"type":"stop"}', '', 'phone')).toMatchObject({ kind: 'refused', reason: 'invalid-state' });
    expect(app.uploadViewJson(UPLOAD_CHOOSING, 'not json', NOW, false, 'phone')).toMatchObject({ kind: 'refused', reason: 'invalid-record' });
  }, 60_000);
});
