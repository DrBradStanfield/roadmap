import { readCode } from '../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as z from '../../packages/health-core/src/zod';
import { StorageError } from '../../packages/health-core/src/adapter';
import { DifferentRecordError } from '../../packages/health-core/src/record-transfer';
import { SchemaTooNewError } from '../../packages/health-core/src/migrate';
import type { EditRejectionReason } from '../../packages/health-core/src/record-edit-rules';
import { appendMeasurement, correctValue } from '../../packages/health-core/src/record-edits';
import type { UploadSaveResult } from '../../packages/health-core/src/upload-save';
import { CLOUD_REASON, FAILED_REASON, FAILURE, REFUSAL_REASON, answerOf, type RefusalReason } from './contract';
import { applyEdit, newRecord, parseEdit, type EditOutcome } from './my-data';
import { applyPressure } from './blood-pressure';
import { applyChatEdit } from './chat-edits';
import { guardedEdit } from './guarded-edit';
import type { UploadRefusalReason } from './upload-doors';
import { engine } from './bundle';
import { cloudFailure } from './cloud-adapters';
import { failureOf } from './failure';
import { uploadStartJson } from './entry';

type Within<A, B> = [A] extends [B] ? true : false;
type Reason<T> = Extract<T, { ok: false }> extends { reason: infer R } ? R : never;
export const producersWithin: [
  Within<Reason<EditOutcome>, RefusalReason>,
  Within<Reason<ReturnType<typeof parseEdit>>, RefusalReason>,
  Within<Reason<ReturnType<typeof applyPressure>>, RefusalReason>,
  Within<Reason<ReturnType<typeof applyChatEdit>>, RefusalReason>,
  Within<EditRejectionReason, RefusalReason>,
  Within<UploadRefusalReason, RefusalReason>,
  Within<Reason<UploadSaveResult>, RefusalReason>,
] = [true, true, true, true, true, true, true];
export const plainTextIsNot: Within<string, RefusalReason> = false;

const NOW = '2026-11-02T08:00:00.000Z';
const DAY = '2026-11-01';
type Row = { producer: string } & z.infer<typeof FAILURE>;

function refused(producer: string, answer: unknown): Row {
  const { ok, reason, message, existingId } = answer as { ok: boolean; reason: RefusalReason; message: string; existingId?: string };
  if (ok !== false) throw new Error(`${producer}: answered ok`);
  return { producer, kind: 'refused', ok, reason, message, ...(existingId !== undefined && { existingId }) };
}

function wire(producer: string, door: string, ...args: unknown[]): Row {
  return row(producer, (engine[door] as (...a: unknown[]) => Envelope)(...args));
}

async function wireLater(producer: string, door: string, ...args: unknown[]): Promise<Row> {
  return row(producer, await (engine[door] as (...a: unknown[]) => Promise<Envelope>)(...args));
}

type Envelope = { ok: true } | z.infer<typeof FAILURE>;
function row(producer: string, answer: Envelope): Row {
  if (answer.ok) throw new Error(`${producer}: answered ok`);
  return { producer, ...answer };
}


async function generate() {
  const file = newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');
  const ok = <T extends { ok: boolean }>(outcome: T) => { if (!outcome.ok) throw new Error('setup refused'); return outcome as Extract<T, { ok: true }>; };
  const weighed = ok(applyEdit(file, { kind: 'add', metric: 'weight', value: 80, day: DAY }, NOW)).file;
  // Keep IDs fixed so refusals naming a row read the same each run.
  const weight = { ...weighed, measurements: weighed.measurements.map((m) => ({ ...m, id: 'row-1' })) };
  const corrected = ok(applyEdit(weight, { kind: 'correct', id: 'row-1', value: 82 }, NOW)).file;
  const pressured = ok(applyPressure(file, { kind: 'bloodPressure', systolic: 120, diastolic: 80, day: DAY }, NOW)).file;
  const pressure = { ...pressured, measurements: pressured.measurements.map((m, at) => ({ ...m, id: `bp-${at + 1}` })) };
  const target = { file, stale: () => null, commit: () => null, answer: () => ({ record: '' }) };
  const field = { kind: 'field', field: 'ldlC', displayValue: 3.4, unitSystem: 'si', date: null };
  const upload = uploadStartJson('phone');
  const record = JSON.stringify(file);
  const cases: Row[] = [
    refused('my-data.ts parseEdit', parseEdit('not json')),
    refused('my-data.ts applyEdit units', applyEdit(file, { kind: 'units', unitSystem: 'x' }, NOW)),
    refused('my-data.ts applyEdit add', applyEdit(file, { kind: 'add', metric: 'weight', value: 9999, day: DAY }, NOW)),
    refused('my-data.ts applyEdit add', applyEdit(file, { kind: 'add', metric: 'weight', value: 80, day: '2099-01-01' }, NOW)),
    refused('my-data.ts applyEdit add', applyEdit(file, { kind: 'add', metric: 'weight', value: 80, day: 'xx' }, NOW)),
    refused('my-data.ts applyEdit add', applyEdit(weight, { kind: 'add', metric: 'weight', value: 81, day: DAY }, NOW)),
    refused('my-data.ts applyEdit correct', applyEdit(weight, { kind: 'correct', id: 'missing', value: 81 }, NOW)),
    refused('my-data.ts applyEdit correct', applyEdit(corrected, { kind: 'correct', id: 'row-1', value: 83 }, NOW)),
    refused('my-data.ts applyEdit supplement', applyEdit(file, { kind: 'supplement', supplementKey: 'zz', supplementName: 'Zz', status: 'stopped' }, NOW)),
    refused('my-data.ts applyEdit labAdd', applyEdit(file, { kind: 'labAdd', series: 'nothing', value: 1 }, NOW)),
    refused('my-data.ts applyEdit labAddName', applyEdit(file, { kind: 'labAddName', name: 'weight', value: 1, unit: 'kg' }, NOW)),
    refused('my-data.ts applyEdit labAddName', applyEdit(file, { kind: 'labAddName', name: 'Ferritin', value: 1, unit: 'furlongs' }, NOW)),
    refused('record-edits.ts appendMeasurement', appendMeasurement(file, { metricType: 'nope', value: 1, now: NOW })),
    refused('record-edits.ts correctValue', correctValue(weight, { id: 'row-1', newValue: 81, expectedValue: 79, now: NOW })),
    refused('blood-pressure.ts applyPressure', applyPressure(file, { kind: 'bloodPressure', systolic: Number.NaN, diastolic: 80, day: DAY }, NOW)),
    refused('blood-pressure.ts applyPressure', applyPressure(file, { kind: 'bloodPressure', systolic: 70, diastolic: 120, day: DAY }, NOW)),
    refused('blood-pressure.ts applyPressure', applyPressure(pressure, { kind: 'bloodPressure', systolic: 121, diastolic: 80, day: DAY }, NOW)),
    refused('blood-pressure.ts applyPressure', applyPressure(pressure, { kind: 'bloodPressure', systolic: 121, diastolic: 80, day: DAY, replace: true, seenIds: [] }, NOW)),
    refused('guarded-edit.ts guardedEdit', guardedEdit(target, { kind: 'add', metric: 'weight', value: 80, day: DAY }, { units: 'conventional' }, NOW)),
    refused('guarded-edit.ts guardedEdit', guardedEdit(target, { kind: 'add', metric: 'lpa', value: 80, day: DAY }, { units: 'si', lpaUnit: 'mg/dL' }, NOW)),
    refused('chat-edits.ts applyChatEdit', applyChatEdit(file, { kind: 'chatEdits', part: 'x', edits: [], today: '2026-11-02' }, NOW)),
    refused('chat-edits.ts applyChatEdit', applyChatEdit(file, { kind: 'chatEdits', part: 'review', edits: [field], today: '2026-11-02', seen: ['gone'] }, NOW)),
    refused('chat-edits.ts applyChatEdit', applyChatEdit(file, { kind: 'chatEdits', part: 'review', edits: [field], today: 'xx' }, NOW)),
    wire('cloud.ts cloudEdit', 'cloudEdit', JSON.stringify({ kind: 'units', unitSystem: 'si' }), 'e1', 'si', NOW),
    wire('bundle.ts applyEditJson', 'applyEditJson', JSON.stringify(weight), JSON.stringify({ kind: 'add', metric: 'weight', value: 81, day: DAY }), NOW, 'phone'),
    wire('bundle.ts screenJson, a thrown Refusal', 'screenJson', '[]', NOW, 'phone'),
    wire('bundle.ts screenJson, a thrown Refusal', 'screenJson', JSON.stringify({ ...file, schemaVersion: 999 }), NOW, 'phone'),
    wire('bundle.ts screenJson, a RecordShapeError', 'screenJson', JSON.stringify({ ...file, measurements: 'x' }), NOW, 'phone'),
    wire('bundle.ts convertJson, any other throw', 'convertJson', 'nope', 1, 'si', 'si'),
    wire('upload-doors.ts uploadStart', 'uploadStartJson', 'nope'),
    wire('upload-doors.ts uploadStep', 'uploadStepJson', '{', '{}', '', 'phone'),
    wire('upload-doors.ts uploadStep', 'uploadStepJson', upload, '{}', '', 'phone'),
    wire('upload-doors.ts uploadView', 'uploadViewJson', upload, 'not json', NOW, false, 'phone'),
    wire('upload-doors.ts uploadView', 'uploadViewJson', upload, JSON.stringify({ ...file, schemaVersion: 999 }), NOW, false, 'phone'),
    await wireLater('upload-save-door.ts uploadSaveRun', 'uploadSaveJson', upload, record, '', NOW, 'phone', 'not json', () => null),
    await wireLater('upload-save-door.ts uploadSaveRun', 'uploadSaveJson', upload, record, 'e1', NOW, 'phone', '{}', () => null),
    await wireLater('upload-save.ts uploadSave', 'uploadSaveJson', upload, record, '', NOW, 'phone', '{}', () => null),
    await wireLater('entry.ts documentOriginal', 'documentOriginal', 'd1'),
    row('cloud-adapters.ts cloudFailure', failureOf(cloudFailure('dropbox', new StorageError('refused', undefined, undefined, 401, undefined, 'refused')))),
    row('cloud-adapters.ts cloudFailure', failureOf(cloudFailure('dropbox', new StorageError('storageQuotaExceeded', undefined, undefined, 403, undefined, 'refused')))),
    row('cloud-adapters.ts cloudFailure', failureOf(cloudFailure('dropbox', new SchemaTooNewError(9, 3)))),
    row('cloud-adapters.ts cloudFailure', failureOf(cloudFailure('dropbox', new Error('no answer')))),
    row('cloud-adapters.ts cloudFailure', failureOf(cloudFailure('dropbox', new DifferentRecordError()))),
  ];
  const reasons = { refused: REFUSAL_REASON.options, cloud: CLOUD_REASON.options, failed: FAILED_REASON.options };
  // For an unknown reason, the Swift decoder must keep the kind and message.
  const decoderOnly = (['refused', 'cloud', 'failed'] as const).map((kind) => ({ kind, ok: false, reason: 'added-later', message: `A later engine's ${kind} words.` }));
  return { reference: 'ios/engine/contract.ts FAILURE; each case from running its producer (engine-failure-cases.test.ts)', reasons, cases, decoderOnly };
}

// Keep the table ASCII so it diffs and hashes the same everywhere.
const asciiJson = (value: unknown) =>
  `${JSON.stringify(value, null, 2).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}\n`;

const TABLE = join(__dirname, '../../packages/health-core/src/__fixtures__/engine-failure-cases.json');
const generated = generate();

describe('US-25 AC37: one failure shape for engine doors, declared ahead of use', () => {
  it('every producer answers in the failure shape, with a reason on its list', async () => {
    for (const { producer, ...failure } of (await generated).cases) expect(FAILURE.safeParse(failure).success, `${producer}: ${failure.reason}`).toBe(true);
  });

  it('equals the committed table', async () => {
    await expect(asciiJson(await generated)).toMatchFileSnapshot(TABLE);
  });

  it('a reason a later engine may add is decoder only: the producers\' lists refuse it', async () => {
    const { decoderOnly } = await generated;
    expect(decoderOnly.map((c) => c.kind)).toEqual(['refused', 'cloud', 'failed']);
    for (const failure of decoderOnly) expect(FAILURE.safeParse(failure).success, failure.kind).toBe(false);
  });

  it('names the reasons the table does not reach', async () => {
    const { cases, reasons } = await generated;
    const reached = new Set(cases.filter((c) => c.kind === 'refused').map((c) => c.reason));
    expect(reasons.refused.filter((r) => !reached.has(r))).toEqual(['erased', 'phone-write', 'core-name', 'engine-error', 'not-ready']);
    const cloudReached = new Set(cases.filter((c) => c.kind === 'cloud').map((c) => c.reason));
    expect(reasons.cloud.filter((r) => !cloudReached.has(r))).toEqual(['no-original']);
    const failedReached = new Set(cases.filter((c) => c.kind === 'failed').map((c) => c.reason));
    expect(reasons.failed.filter((r) => !failedReached.has(r))).toEqual([]);
  });

  it('answerOf reads a value or a failure, nothing else', () => {
    const answer = answerOf(z.string());
    expect(answer.safeParse({ ok: true, value: 'text' }).success).toBe(true);
    expect(answer.safeParse({ kind: 'cloud', ok: false, reason: 'unreachable', message: 'm' }).success).toBe(true);
    expect(answer.safeParse({ ok: true }).success).toBe(false);
    expect(answer.safeParse({ kind: 'refused', ok: false, reason: 'made-up', message: 'm' }).success).toBe(false);
    expect(answer.safeParse({ kind: 'failed', ok: true, reason: 'engine-error', message: 'm' }).success).toBe(false);
  });

  it('matches the hash the Swift decoder was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../HealthRoadmapTests/EngineFailureTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check each changed case, then update tableSHA256').toBe(hash);
  });
});
