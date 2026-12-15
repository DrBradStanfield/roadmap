// US-78 AC18-21. All rows travel in the opaque record across the existing bridge.
import { expect, it } from 'vitest';
import { versionFive, concurrentRows, expectedRows, privateFields } from '../../packages/health-core/src/medication-record.fixtures';
import { applyEditJson, chatContextJson, mergeJson, phoneEdit } from './entry';
import { add, FakeDropbox, NOW, phone } from './cloud.test-helpers';

it('both phone edit doors preserve the logs across a merge and omit them from chat', () => {
  const record = JSON.stringify(versionFive());
  const remote = JSON.stringify({ ...versionFive(), ...concurrentRows() });
  const edit = add('2026-10-03');
  for (const answer of [applyEditJson(record, edit, NOW, 'phone'), phoneEdit(record, edit, 0, 'si', 'nmol/L', NOW, 'phone', '{}')]) {
    const saved = JSON.parse(answer).record;
    expect(JSON.parse(saved).measurements).toHaveLength(1);
    expect(JSON.parse(saved)).toMatchObject(versionFiveRows());
    for (const [a, b] of [[saved, remote], [remote, saved]]) {
      const merged = mergeJson(a, b, NOW, 'phone');
      expect(JSON.parse(merged)).toMatchObject(expectedRows());
      const context = chatContextJson(merged, NOW, 'phone');
      expect(JSON.parse(context)).toHaveProperty('measurementHistory');
      expect(context).not.toMatch(privateFields);
    }
  }
});

function versionFiveRows() {
  const { schemaVersion, medicationRecords, medicationDecisions } = versionFive();
  return { schemaVersion, medicationRecords, medicationDecisions };
}

it('a live cloud edit mirrors both logs and retries a conflicting upload', async () => {
  const dropbox = new FakeDropbox();
  dropbox.put(versionFive());
  const { engine, state } = await phone(dropbox);
  const { erase } = JSON.parse(await engine.cloudOpen('dropbox', 'phone', false, false));
  dropbox.beforeNextUpload = () => dropbox.put({ ...versionFive(), ...concurrentRows() });
  const outcome = JSON.parse(engine.cloudEdit(add('2026-10-04'), erase, 'si', NOW));
  expect(outcome.ok).toBe(true);
  expect(JSON.parse(outcome.record)).toMatchObject(versionFiveRows());
  expect(JSON.parse(state.phoneText!)).toMatchObject(versionFiveRows());
  expect(await engine.cloudFlush()).toBe('saved');
  expect(dropbox.record).toMatchObject(expectedRows());
  expect(dropbox.record.measurements).toHaveLength(1);
  expect(state.pending).toBe(false);
  const changed = state.events.filter(([event]) => event === 'changed').at(-1)!;
  expect(JSON.parse(JSON.parse(changed[1]).record)).toMatchObject(expectedRows());
});
