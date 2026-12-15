// US-78 AC5, AC16, AC24. Run the same bundle and phone natives as the cloud tests.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sample, now } from '../../packages/health-core/src/medication-provider.fixtures';
import { medicationList } from '../../packages/health-core/src/health-records-medications';
import { reviewSnapshot, saveMedicationReview, type Draft } from '../../packages/health-core/src/medication-review';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { days, FakeDropbox, phone, recordWith } from './cloud.test-helpers';
import { contractSchema, engineDoorsSwift, generatedFiles } from './contract-swift';
import * as entry from './entry';

const batch = JSON.stringify([sample('Lipitor 20 mg')]);
const ctx = { now, recordId: 'phone', incomplete: false };
const names = ['medicationImportJson', 'medicationListJson', 'medicationReviewJson', 'medicationReviewSaveJson', 'medicationRecordsRulesJson'] as const;

it.each(names)('requires %s to exist and stay optional for the Swift availability check', (name) => {
  const schema = contractSchema();
  const door = schema.doors[name];
  delete schema.doors[name];
  expect(() => engineDoorsSwift(schema)).toThrow(name);
  schema.doors[name] = { ...door, optionalDoor: undefined };
  expect(() => engineDoorsSwift(schema)).toThrow(name);
});

it('keeps every new door optional and the installed bridge unchanged', () => {
  const bytes = readFileSync(join(__dirname, 'bridge-contract.json'), 'utf8');
  expect(generatedFiles()['engine/bridge-contract.json']).toBe(bytes);
  expect(createHash('sha256').update(bytes).digest('hex').slice(0, 16)).toBe('7f19eeb6cad4bb11');
  const swift = generatedFiles()['HealthRoadmap/Engine/Generated/EngineDoors.swift'];
  for (const name of names) {
    expect(bytes).not.toContain(name);
    expect(swift).toContain(`optionalCall("${name}"`);
  }
  expect(JSON.parse(entry.medicationRecordsRulesJson())).toEqual({ version: 1 });
});

it('returns counts alone beside the phone copy, replays without writing and draws the shared views', async () => {
  const call = (record: string) => entry.medicationImportJson(batch, record, 'phone', '', now, 'phone');
  const first = JSON.parse(await call(''));
  expect(first.outcome).toEqual({ medicines: 1, added: 1, alreadyInRecord: 0, withdrawn: 0, notRead: 0 });
  expect(JSON.parse(await call(first.record))).toEqual({ ...first, outcome: { ...first.outcome, medicines: 0, added: 0, alreadyInRecord: 1 } });
  const file = JSON.parse(first.record) as RoadmapFile;
  expect(file.schemaVersion).toBe(5);
  expect(file.medications).toEqual([]);
  expect(JSON.parse(entry.medicationListJson(first.record, now, 'phone'))).toEqual(medicationList(file, now));
  const snapshot = JSON.parse(entry.medicationReviewJson(first.record, 'phone', false, now, 'phone'));
  expect(snapshot).toEqual(reviewSnapshot(file, ctx));
  expect(snapshot.offers).toHaveLength(1);
  expect(JSON.parse(entry.medicationReviewJson(first.record, 'phone', true, now, 'phone')).offers).toEqual(snapshot.offers);
  const draft: Draft = { ...snapshot, choices: [{ kind: 'taking', drug: 'atorvastatin', dose: 20 }] };
  const save = (record: string, incomplete = false) => entry.medicationReviewSaveJson(JSON.stringify(draft), incomplete, record, 'phone', '', now, 'phone');
  for (const [choice, problem] of [
    [{ kind: 'untouched' }, { code: 'empty' }],
    [{ kind: 'taking', drug: 'atorvastatin', dose: 'unconfirmed' }, { code: 'dose', index: 0 }],
  ]) {
    const json = JSON.stringify({ ...draft, choices: [choice] });
    expect(JSON.parse(await entry.medicationReviewSaveJson(json, false, first.record, 'phone', '', now, 'phone')))
      .toEqual({ ok: false, problem, record: '', outcome: { confirmed: 0 } });
  }
  expect(JSON.parse(await save(first.record, true)).outcome).toEqual({ confirmed: 1 });
  const saved = JSON.parse(await save(first.record));
  expect(saved.outcome).toEqual({ confirmed: 1 });
  const stripIds = (f: RoadmapFile) => JSON.parse(JSON.stringify(f, (k, v) => k === 'id' ? undefined : v));
  expect(stripIds(JSON.parse(saved.record))).toEqual(stripIds(saveMedicationReview(file, draft, ctx).file));
  await expect(save(saved.record)).rejects.toMatchObject({ reason: 'record-changed' });
});

it('returns the form problem when taking semaglutide without choosing a form', async () => {
  const orders = JSON.stringify([sample('semaglutide')]);
  const { record } = JSON.parse(await entry.medicationImportJson(orders, '', 'phone', '', now, 'phone'));
  const snapshot = JSON.parse(entry.medicationReviewJson(record, 'phone', false, now, 'phone'));
  const draft = JSON.stringify({ ...snapshot, choices: [{ kind: 'chooseForm' }] });
  const reply = await entry.medicationReviewSaveJson(draft, false, record, 'phone', '', now, 'phone');
  expect(JSON.parse(reply)).toMatchObject({ ok: false, problem: { code: 'form', index: 0 } });
});

async function opened() {
  const cloud = new FakeDropbox();
  cloud.put(await recordWith([], 'web'));
  const { engine, state } = await phone(cloud);
  const { session, erase } = JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false));
  const app = engine as typeof engine & Pick<typeof entry, typeof names[number]>;
  const id = String(session);
  const run = (identity = id, seen = erase) => app.medicationImportJson(batch, '', identity, seen, now, 'phone').then((s) => JSON.parse(s));
  return { cloud, app, state, run, id, erase };
}

it('edits the live file, mirrors first and keeps both concurrent edits across a Dropbox conflict retry', async () => {
  const { cloud, app, state, run, id, erase } = await opened();
  const other = await recordWith(['2026-10-01'], 'web');
  const pending = run();
  const edit = JSON.stringify({ kind: 'add', metric: 'weight', value: 80, day: '2026-10-02' });
  expect(JSON.parse(app.cloudEdit(edit, erase, 'si', now)).ok).toBe(true);
  const imported = await pending;
  expect(imported.outcome.added).toBe(1);
  expect(days(JSON.parse(imported.record))).toEqual(['2026-10-02']);
  expect(state.pending).toBe(true);
  expect(JSON.parse(state.phoneText!).medicationRecords).toHaveLength(1);
  cloud.beforeNextUpload = () => cloud.put(other);
  expect(await app.cloudFlush()).toBe('saved');
  expect(days(cloud.record)).toEqual(['2026-10-01', '2026-10-02']);
  expect(cloud.record.medicationRecords).toHaveLength(1);
  const replay = await run();
  expect(replay.outcome.alreadyInRecord).toBe(1);
  expect(state.pending).toBe(false);
  const snapshot = JSON.parse(app.medicationReviewJson(replay.record, id, false, now, 'phone'));
  const draft = JSON.stringify({ ...snapshot, choices: [{ kind: 'taking', drug: 'atorvastatin', dose: 20 }] });
  const save = () => app.medicationReviewSaveJson(draft, false, '', id, erase, now, 'phone').then((s) => JSON.parse(s));
  expect((await save()).outcome.confirmed).toBe(1);
  expect(await save()).toMatchObject({ ok: false, reason: 'record-changed' });
  expect(await app.cloudFlush()).toBe('saved');
  expect(cloud.record.medications).toHaveLength(1);
  expect(cloud.record.medicationDecisions).toHaveLength(1);
});

it('refuses a changed session, erase and failed mirror without leaking the native error or changing the working copy', async () => {
  const { app, run, state, id, erase } = await opened();
  expect(await run(id, 'stale')).toMatchObject({ reason: 'erased' });
  await app.cloudClose(false);
  const next = JSON.parse(await app.cloudOpen('dropbox', 'phone', false, false));
  expect(next.erase).toBe(erase);
  expect(await run()).toMatchObject({ reason: 'not-open' });
  state.phoneWriteError = 'sensitive';
  const failed = await run(String(next.session));
  expect(failed).toMatchObject({ reason: 'phone-write' });
  expect(JSON.stringify(failed)).not.toContain('sensitive');
  state.phoneWriteError = '';
  expect((await run(String(next.session))).outcome.added).toBe(1);
});
