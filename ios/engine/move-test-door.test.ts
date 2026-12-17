import { describe, expect, it } from 'vitest';
import { createCoreRow } from '../../packages/health-core/src/blood-tests';
import { createLabValue, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { FakeDropbox, phone } from './cloud.test-helpers';
import { context, draw, from, move, preview, reportDraw, to } from './move-test.test-helpers';

const changed = { kind: 'changed', message: 'This test changed on another device, so nothing moved.' };
const question = "Move the blood test from 12 Mar '24 to 21 Feb '24? ";
const row = { id: 'a', text: 'LDL cholesterol 3.2 mmol/L' };
const one = { kind: 'preview', from, to, question: question + '1 value moves.', rows: [row], clashes: [], success: "Moved to 21 Feb '24." };

it('refuses a cloud move without an open session and writes nothing', async () => {
  const { engine, state } = await phone(new FakeDropbox());
  const before = state.phoneText;
  const request = { ...move, target: 'cloud', record: JSON.stringify(draw()) };
  expect(JSON.parse(engine.moveTestJson(JSON.stringify(request)))).toMatchObject({ ok: false, reason: 'not-open' });
  expect(state.phoneText).toBe(before);
});

describe.each(['phone', 'cloud'])('US-04 AC10 on %s', target => {
  async function open(file: RoadmapFile) {
    const box = new FakeDropbox();
    box.put(file);
    const { engine, state } = await phone(box);
    const shown = target === 'phone' ? { record: JSON.stringify(file), erase: '' }
      : JSON.parse(await engine.cloudOpen('dropbox', context.deviceId, false, false));
    let record = shown.record;
    const ask = (request: object) => JSON.parse(engine.moveTestJson(JSON.stringify({ record, ...request })));
    const save = (changes = {}) => {
      const result = ask({ ...move, target, erase: shown.erase, ...changes });
      // The phone store serializes edits against the last accepted file.
      if (result.kind === 'saved') record = result.record;
      return result;
    };
    return { ask, save, engine, state };
  }

  it('excludes vitals, struck rows and every row on a day needing the legacy check', async () => {
    const file = draw(2.9);
    file.profile.unitSystem = 'conventional';
    file.labValues.push({ ...file.labValues[0], id: 'old', status: 'entered-in-error' },
      createCoreRow({ id: 'l', metric: 'lpa', value: 50, recordedAt: from, createdAt: '2026-09-08T00:00:00Z' }));
    const { ask, save, state } = await open(file);
    const before = state.phoneText;
    const units = { units: 'conventional', lpaUnit: 'mg/dL' };
    expect(ask({ ...context, ...units, kind: 'eligible' })).toEqual({
      kind: 'eligible', rowIds: ['b'], title: "Change this test's date",
    });
    expect(ask({ ...preview, ...units })).toEqual(changed);
    expect(save({ ...units, expectedIds: ['a', 'l'], keep: { b: 'moving' } })).toEqual(changed);
    expect(state.phoneText).toBe(before);
  });

  it('keeps a later Lp(a) result and an additional test eligible', async () => {
    const file = draw();
    file.profile.unitSystem = 'conventional';
    file.labValues.push(createCoreRow({ id: 'l', metric: 'lpa', value: 50, recordedAt: from, createdAt: '2026-10-13T02:30:00Z' }),
      createLabValue({ id: 'f', metricName: 'ferritin', value: 210, unit: 'µg/L', recordedAt: from, createdAt: context.now }));
    const { ask } = await open(file);
    expect(ask({ ...context, units: 'conventional', lpaUnit: 'mg/dL', kind: 'eligible' }).rowIds.sort()).toEqual(['a', 'f', 'l']);
  });

  it('rejects malformed choices before writing', async () => {
    const { save, state } = await open(draw(2.9));
    const before = state.phoneText;
    expect(save({ keep: { b: 'other' } })).toMatchObject({ ok: false, kind: 'failed' });
    expect(state.phoneText).toBe(before);
  });

  it('shows one value and applies the selected per-test unit', async () => {
    const { ask } = await open(draw());
    expect(ask(preview)).toEqual(one);
    expect(ask({ ...preview, choicesJson: '{"ldl":"conventional"}' }).rows[0].text).toBe('LDL cholesterol 124 mg/dL');
  });

  it('shows several values and marks an identical match', async () => {
    const file = draw(3.2);
    file.labValues.push(createCoreRow({ id: 'p', metric: 'psa', value: 1.1, recordedAt: from, createdAt: context.now }));
    const { ask } = await open(file);
    expect(ask(preview)).toEqual({ ...one, question: question + '2 values move.', rows: [
      { id: 'a', text: row.text + ' (already there, same value)' }, { id: 'p', text: 'PSA 1.1 ng/mL' },
    ] });
  });

  it('shows a dated report and both clash choices, and refuses missing or extra answers', async () => {
    const { ask, save, state } = await open(reportDraw());
    const before = state.phoneText;
    expect(ask(preview)).toEqual({ ...one, report: 'The uploaded report keeps its own date.', clashes: [
      { heldId: 'b', heading: "LDL cholesterol on 21 Feb '24:", held: 'keep 2.9 mmol/L (already there)', moving: 'use 3.2 mmol/L (moving)' },
    ] });
    expect(save()).toEqual(changed);
    expect(save({ keep: { b: 'moving', extra: 'held' } })).toEqual(changed);
    expect(state.phoneText).toBe(before);
  });

  it.each(['empty', 'held', 'moving'])('moves once with %s', async choice => {
    const { save, state } = await open(draw(choice === 'empty' ? undefined : 2.9));
    const answers = { keep: choice === 'empty' ? {} : { b: choice } };
    const saved = save({ ...answers, ...(target === 'cloud' && { record: 'ignored' }) });
    expect(saved.kind).toBe('saved');
    const file: RoadmapFile = JSON.parse(saved.record);
    expect(file.labValues.filter(r => r.status === 'active')).toEqual([expect.objectContaining({
      recordedAt: to, ...(choice === 'held' ? { id: 'b', value: 2.9 } : { correctsId: 'a', value: 3.2, source: 'manual_correction' }),
    })]);
    expect(file.measurements[0].recordedAt).toBe(from);
    const after = state.phoneText;
    if (target === 'cloud') {
      const mirrored: RoadmapFile = JSON.parse(after!);
      expect(mirrored.labValues).toHaveLength(file.labValues.length);
      expect(mirrored.labValues).toEqual(expect.arrayContaining(file.labValues));
    }
    expect(save(answers)).toEqual(changed);
    expect(state.phoneText).toBe(after);
  });

  it.each([{ units: 'conventional' }, { lpaUnit: 'mg/dL' }])('writes nothing when the shown units differ (%j)', async shown => {
    const { save, state } = await open(draw());
    const before = state.phoneText;
    expect(save(shown)).toMatchObject({ ok: false, reason: 'units-changed' });
    expect(state.phoneText).toBe(before);
  });

  it('writes nothing when the source day has only a vital', async () => {
    const file = draw();
    file.labValues = [];
    const { save, state } = await open(file);
    const before = state.phoneText;
    expect(save({ expectedIds: [] })).toMatchObject({ kind: 'invalid', reason: 'empty-day' });
    expect(state.phoneText).toBe(before);
  });

  it('writes nothing when two active values share a source slot', async () => {
    const file = draw();
    file.labValues.push({ ...file.labValues[0], id: 'second', value: 2.9 });
    const { save, state } = await open(file);
    const before = state.phoneText;
    expect(save({ expectedIds: ['a', 'second'] })).toMatchObject({ kind: 'invalid', reason: 'duplicate-slot' });
    expect(state.phoneText).toBe(before);
  });

  it('rejects a replaced source and an erase since opening', async () => {
    const file = draw();
    file.labValues[0].id = 'replaced';
    const { save, state } = await open(file);
    const before = state.phoneText;
    expect(save()).toEqual(changed);
    expect(save({ expectedIds: ['replaced'], epoch: 1, erase: 'old' })).toMatchObject({ ok: false, reason: 'erased' });
    expect(state.phoneText).toBe(before);
  });

  it.each([[from, 'same-day', 'The test is already on that day.'], ['2099-01-01', 'future-date', 'That day has not happened yet.'],
    ['2024-02-31', 'invalid-date', 'That is not a date.']])('refuses %s', async (to, reason, message) => {
    const { ask, save, state } = await open(draw());
    const before = state.phoneText;
    const invalid = { kind: 'invalid', reason, message };
    expect(ask({ ...preview, to })).toEqual(invalid);
    expect(save({ to })).toEqual(invalid);
    expect(state.phoneText).toBe(before);
  });

  if (target === 'cloud') it('writes nothing while an erase runs', async () => {
    const { save, state, engine } = await open(draw());
    const before = state.phoneText;
    const erase = engine.cloudErase(null, context.now);
    expect(save()).toMatchObject({ ok: false, reason: 'erased' });
    expect(state.phoneText).toBe(before);
    await erase;
  });
});
