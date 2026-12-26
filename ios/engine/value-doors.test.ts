import { describe, expect, it } from 'vitest';
import { createCoreRow } from '../../packages/health-core/src/blood-tests';
import { createEmptyFile, createLabValue, createMeasurement, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { FakeDropbox, phone } from './cloud.test-helpers';
import { otherUnitJson } from './value-doors';

const now = '2026-10-21T08:00:00.000Z';
const deviceId = 'phone';
const day = '2026-10-12';
const dates = { [day]: '12 Oct 2026' };
const changed = { kind: 'changed', message: 'Not saved: your record changed since you asked.' };
const body = (value: string) =>
  `${value}, 12 Oct 2026. It will stop counting towards your plan. Your record keeps it, marked as an error.`;

function record() {
  const file = createEmptyFile({ now, deviceId });
  file.schemaVersion = 5;
  file.measurements.push(
    createMeasurement({ id: 'w', metricType: 'weight', recordedAt: day, value: 80, createdAt: now }),
    createMeasurement({ id: 's', metricType: 'systolic_bp', recordedAt: day, value: 128, createdAt: now }),
    createMeasurement({ id: 'd', metricType: 'diastolic_bp', recordedAt: day, value: 82, createdAt: now }));
  file.labValues.push(createCoreRow({ id: 'l', metric: 'ldl', value: 3.2, recordedAt: day, createdAt: now }),
    createLabValue({ id: 'f', metricName: 'ferritin', value: 210, unit: 'µg/L', recordedAt: day, createdAt: now }));
  return file;
}

describe.each(['phone', 'cloud'])('US-04 AC12 removes a saved value on %s', target => {
  async function open(file: RoadmapFile) {
    const box = new FakeDropbox();
    box.put(file);
    const { engine } = await phone(box);
    const shown = target === 'phone' ? { record: JSON.stringify(file), erase: '' }
      : JSON.parse(await engine.cloudOpen('dropbox', deviceId, false, false));
    let held: string = shown.record;
    const ask = (request: object) => JSON.parse(engine.removeValueJson(JSON.stringify({ record: held, deviceId, now, ...request })));
    return {
      offer: (metric: string, extra = {}) => ask({ kind: 'offer', choicesJson: '{}', metric, dates, ...extra }),
      remove: (ids: string[], extra = {}) => {
        const answer = ask({ kind: 'remove', ids, target, erase: shown.erase, epoch: 0, ...extra });
        if (answer.kind === 'saved') held = answer.record;
        return answer;
      },
      read: () => JSON.parse(held) as RoadmapFile,
      engine,
    };
  }
  const statusOf = (file: RoadmapFile) => Object.fromEntries([...file.measurements, ...file.labValues].map(r => [r.id, r.status]));

  it('asks in the approved words, in the unit and on the day the row shows', async () => {
    const { offer } = await open(record());
    expect(offer('ldl')).toEqual({
      kind: 'offer', action: 'Remove', title: 'Remove this value?', remove: 'Remove this value', keep: 'Keep it',
      changed: changed.message, values: [{ rowId: 'l', ids: ['l'], body: body('LDL cholesterol 3.2 mmol/L') }],
    });
    expect(offer('ldl', { choicesJson: '{"ldl":"conventional"}' }).values[0].body).toBe(body('LDL cholesterol 124 mg/dL'));
    expect(offer('ferritin', { series: 'lab' }).values).toEqual([{ rowId: 'f', ids: ['f'], body: body('Ferritin 210 µg/L') }]);
    const [pair, ...more] = offer('blood_pressure').values;
    expect(more).toEqual([]);
    expect(pair).toMatchObject({ ids: ['s', 'd'], body: body('Blood pressure 128/82 mmHg') });
  });

  it('names an older result in the unit it was saved in', async () => {
    const file = record();
    file.labValues.push(createLabValue({ id: 'old', metricName: 'ferritin', value: 427, unit: 'pmol/L', recordedAt: '2025-03-04', createdAt: now }));
    const { offer } = await open(file);
    const asked = offer('ferritin', { series: 'lab', dates: { ...dates, '2025-03-04': '4 Mar 2025' } }).values;
    expect(asked.map((v: { body: string }) => v.body.split('. ')[0])).toEqual(['Ferritin 210 µg/L, 12 Oct 2026', 'Ferritin 427 pmol/L, 4 Mar 2025']);
  });

  it('offers nothing for a struck row, a worked-out series or a day with no date sent', async () => {
    const file = record();
    file.labValues[0].status = 'entered-in-error';
    const { offer } = await open(file);
    expect(offer('ldl').values).toEqual([]);
    expect(offer('whtr', { series: 'whtr' }).values).toEqual([]);
    expect(offer('weight', { dates: {} }).values).toEqual([]);
  });

  it('marks only the named rows as errors and keeps every row', async () => {
    const { remove, read } = await open(record());
    const before = read();
    expect(remove(['l'])).toMatchObject({ kind: 'saved' });
    const after = read();
    expect(statusOf(after)).toEqual({ w: 'active', s: 'active', d: 'active', l: 'entered-in-error', f: 'active' });
    expect(after.labValues[0]).toEqual({ ...before.labValues[0], status: 'entered-in-error' });
    expect(after.measurements).toEqual(before.measurements);
  });

  it('removes a blood pressure whole, never one half of a pair, and a lone half by itself', async () => {
    const pair = await open(record());
    expect(pair.remove(['s'])).toEqual(changed);
    expect(pair.remove(['s', 'd'])).toMatchObject({ kind: 'saved' });
    expect(statusOf(pair.read())).toMatchObject({ s: 'entered-in-error', d: 'entered-in-error' });

    const file = record();
    file.measurements = file.measurements.filter(row => row.id !== 'd');
    const lone = await open(file);
    expect(lone.offer('blood_pressure').values).toMatchObject([{ ids: ['s'], body: body('Blood pressure 128/– mmHg') }]);
    expect(lone.remove(['s'])).toMatchObject({ kind: 'saved' });
    expect(statusOf(lone.read())).toMatchObject({ s: 'entered-in-error' });
  });

  it('writes nothing once the rows changed or an erase landed since the ask', async () => {
    const { remove, read } = await open(record());
    remove(['l']);
    const held = read();
    expect(remove(['l'])).toEqual(changed);
    expect(remove(['f', 'gone'])).toEqual(changed);
    expect(remove(['f'], target === 'phone' ? { epoch: 1 } : { erase: '[1,"later"]' })).toEqual(changed);
    expect(read()).toEqual(held);
  });

  it('never brings a removed Apple Health reading back at the next sync', async () => {
    const samples = [{ externalId: 'sample-1', metricType: 'waist', value: 90, measuredAt: `${day}T08:00:00+13:00` }];
    const { engine, remove, read } = await open(record());
    const sync = (from: string) => JSON.parse(target === 'phone'
      ? engine.applyEditJson(from, JSON.stringify({ kind: 'appleHealth', samples }), now, deviceId)
      : engine.cloudEdit(JSON.stringify({ kind: 'appleHealth', samples }), read0.erase, 'si', now, '{}', 'nmol/L')).record as string;
    const read0 = target === 'phone' ? { erase: '' } : JSON.parse(await engine.cloudOpen('dropbox', deviceId, false, false));
    const held = sync(JSON.stringify(read()));
    const waist = (JSON.parse(held) as RoadmapFile).measurements.find(row => row.metricType === 'waist')!;
    expect(waist.status).toBe('active');
    const saved = remove([waist.id], { record: held, erase: read0.erase });
    expect(saved.kind).toBe('saved');
    const again = (JSON.parse(sync(saved.record)) as RoadmapFile).measurements.filter(row => row.metricType === 'waist');
    expect(again.map(row => [row.id, row.status])).toEqual([[waist.id, 'entered-in-error']]);
  });
});

it('US-04 AC12 refuses a cloud removal with no cloud open', async () => {
  const { engine } = await phone(new FakeDropbox());
  const request = { kind: 'remove', record: JSON.stringify(record()), deviceId, now, ids: ['l'], target: 'cloud', erase: '', epoch: 0 };
  expect(JSON.parse(engine.removeValueJson(JSON.stringify(request)))).toMatchObject({ ok: false, reason: 'not-open' });
});

it('US-03 AC8 asks the web’s question only when the number fits the other unit', () => {
  const ask = (metric: string, typed: string, unit: string) => JSON.parse(otherUnitJson(metric, typed, unit));
  expect(ask('ldl', '130', 'si')).toEqual({ unit: 'conventional', question: 'Is this in mg/dL?', action: 'Change to mg/dL' });
  expect(ask('ldl', '3.2', 'si')).toBeNull();
  expect(ask('ldl', '99999', 'si')).toBeNull();
  expect(ask('lpa', '700', 'si')).toBeNull();
  expect(ask('ferritin', '130', 'si')).toBeNull();
  expect(ask('ldl', '130', 'mg/dL')).toBeNull();
});
