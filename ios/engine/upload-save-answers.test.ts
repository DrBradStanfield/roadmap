import { afterEach, expect, it, vi } from 'vitest';
import { NO_CHOICES } from '../../packages/health-core/src/upload-choices';
import { FakeDropbox, NOW, phone, recordWith, type Engine } from './cloud.test-helpers';
import { uploadSaveJson } from './upload-doors.test-helpers';
import { capture } from './optional-answers.test-helpers';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('US-25 AC60: save counts, refusals and the cloud erase', async () => {
  // The archived report gets a new id and the current time.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
  vi.spyOn(globalThis.crypto, 'randomUUID').mockReturnValue('00000000-0000-4000-8000-000000000001');
  const extraction = { classification: 'lab_report', reportDate: '2026-10-01', additionalValues: [], unrecognized: [], document: null,
    values: [{ metric: 'ldl', valueSI: 500, displayValue: 500, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' }] };
  const report = { id: 'report', name: 'report.pdf', bytes: 1, hash: 'h-report', pages: { count: 1, truncated: false },
    status: { s: 'read', extraction, choices: NO_CHOICES } };
  const pick = { phase: 'saving', platform: 'phone', run: 1, started: NOW, firstRead: NOW, attempt: 1, files: [] };
  const reviewed = [false, true].map((lab) => ({ file: 'report', ref: lab ? 'other' : 'core', lab }));
  const save = async (state: object): Promise<unknown> => JSON.parse(await uploadSaveJson(JSON.stringify(state), '', '', NOW, 'phone', '{}', () => null));
  const local = await save({ ...pick, files: [report], reviewed });
  const refused = await save({ phase: 'choosing', platform: 'phone', run: 0 });
  const store = new FakeDropbox();
  store.put(await recordWith([], 'phone'));
  const { engine } = await phone(store);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false)) as { erase: string };
  const cloudSave = (engine as Engine & { uploadSaveJson: typeof uploadSaveJson }).uploadSaveJson;
  const cloud: unknown = JSON.parse(await cloudSave(JSON.stringify(pick), '', erase, NOW, 'phone', '{}', () => null));
  capture('uploadSaveJson', { local, refused, cloud });
  expect(local).toMatchObject({ ok: true, outcome: { skippedValues: 1, skippedLabValues: 1 } });
  expect(cloud).toMatchObject({ ok: true, erase });
});
