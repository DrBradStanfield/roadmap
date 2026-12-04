import { describe, it, expect, vi } from 'vitest';
import { toCanonicalValue, type UnitSystem } from '@roadmap/health-core/units';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { activeRowIndex, routeTasksToSaves, slotOf, type SaveTask } from './matrix-save';

/** One cell's values on a day, the rows it expects under them (none named:
 *  empty slots), and the unit it was typed in. */
function task(date: string, values: Record<string, number>, expected: Record<string, string | null> = {}, unit: UnitSystem = 'si'): SaveTask {
  return { date, values, expected, unit };
}

function m(
  metricType: string,
  value: number,
  date: string,
  id = `${metricType}-${date}`,
  status: 'active' | 'entered-in-error' = 'active',
): ApiMeasurement {
  return {
    id, metricType, value,
    recordedAt: `${date}T09:00:00.000Z`,
    createdAt: `${date}T09:00:00.000Z`,
    source: 'manual', status, correctsId: null, externalId: null,
  };
}

describe('activeRowIndex', () => {
  it('indexes one active row per (date, metric)', () => {
    const idx = activeRowIndex([m('weight', 80, '2024-03-01', 'w1')]);
    expect(idx.get('2024-03-01|weight')?.id).toBe('w1');
  });

  it('ignores entered-in-error rows (tombstones never collide)', () => {
    const idx = activeRowIndex([m('weight', 80, '2024-03-01', 'w1', 'entered-in-error')]);
    expect(idx.has('2024-03-01|weight')).toBe(false);
  });

  it('treats a missing status as active', () => {
    const row = { ...m('weight', 80, '2024-03-01', 'w1') } as ApiMeasurement;
    delete (row as { status?: unknown }).status;
    expect(activeRowIndex([row]).has('2024-03-01|weight')).toBe(true);
  });
});

/** The router with a pair insert that answers ok unless a test passes its own (US-02 AC16). */
type Route = Parameters<typeof routeTasksToSaves>;
const route = (tasks: Route[0], history: Route[1], onInsert: Route[2], onCorrect: Route[3], onInsertPair: Route[4] = vi.fn().mockResolvedValue('ok')) =>
  routeTasksToSaves(tasks, history, onInsert, onCorrect, onInsertPair);

describe('routeTasksToSaves', () => {
  // Empty slot → INSERT.
  it('inserts a fresh value when the slot is empty', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn();
    const refused = await route([task('2024-03-01', { weight: 82 })], [], onInsert, onCorrect);
    expect(refused.size).toBe(0);
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'weight', 82);
    expect(onCorrect).not.toHaveBeenCalled();
  });

  // A slot holding the row the cell was typed against → a correction of it.
  it('corrects the row the cell expects, never inserts beside it', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('weight', 80, '2024-03-01', 'w1')];
    const refused = await route([task('2024-03-01', { weight: 82 }, { weight: 'w1' })], history, onInsert, onCorrect);
    expect(refused.size).toBe(0);
    expect(onCorrect).toHaveBeenCalledWith('w1', 82);
    expect(onInsert).not.toHaveBeenCalled();
  });

  // A BP pair corrects each half against its own row.
  it('corrects each half of a blood pressure against its own row', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [
      m('systolic_bp', 130, '2024-03-01', 'sys1'),
      m('diastolic_bp', 85, '2024-03-01', 'dia1'),
    ];
    const pair = task('2024-03-01', { systolic_bp: 128, diastolic_bp: 82 }, { systolic_bp: 'sys1', diastolic_bp: 'dia1' });
    const refused = await route([pair], history, onInsert, onCorrect);
    expect(refused.size).toBe(0);
    expect(onCorrect).toHaveBeenCalledWith('sys1', 128);
    expect(onCorrect).toHaveBeenCalledWith('dia1', 82);
    expect(onInsert).not.toHaveBeenCalled();
  });

  // US-02 AC16: a half alone is refused, so a new reading is one write of both halves.
  it('a blood pressure on a day holding neither half is one pair insert, never two half inserts', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onInsertPair = vi.fn().mockResolvedValue('ok');
    const refused = await route([task('2024-03-01', { systolic_bp: 128, diastolic_bp: 82 })], [], onInsert, vi.fn(), onInsertPair);
    expect(refused.size).toBe(0);
    expect(onInsertPair.mock.calls).toEqual([['2024-03-01', 128, 82]]);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('a refused pair insert keeps both halves, with its answer', async () => {
    const onInsertPair = vi.fn().mockResolvedValue('invalid');
    const refused = await route([task('2024-03-01', { systolic_bp: 128, diastolic_bp: 82 })], [], vi.fn(), vi.fn(), onInsertPair);
    expect(refused).toEqual(new Map([[slotOf('2024-03-01', 'systolic_bp'), 'invalid'], [slotOf('2024-03-01', 'diastolic_bp'), 'invalid']]));
  });

  // One half held, the other empty: a correction and an insert.
  it('splits a pair into a correction and an insert, slot by slot', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('systolic_bp', 130, '2024-03-01', 'sys1')];
    const pair = task('2024-03-01', { systolic_bp: 128, diastolic_bp: 82 }, { systolic_bp: 'sys1', diastolic_bp: null });
    await route([pair], history, onInsert, onCorrect);
    expect(onCorrect).toHaveBeenCalledWith('sys1', 128);
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'diastolic_bp', 82);
  });

  // US-03 AC2 (Codex R1, 2026-09-24, round 5): the page can show an older
  // record than the store holds (a remote change held back while the profile
  // is being edited). Each write names the row it expects to replace, and is
  // checked against the store's own rows just before it lands.
  it('writes nothing to a slot another writer filled since the cell was typed, and answers it as changed', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('ldl', 3.0, '2024-03-01', 'theirs')];
    const refused = await route(
      [task('2024-03-01', { ldl: 3.2 }, { ldl: null }), task('2024-03-01', { hdl: 1.4 }, { hdl: null })],
      history, onInsert, onCorrect,
    );
    expect(refused).toEqual(new Map([[slotOf('2024-03-01', 'ldl'), 'changed']]));
    expect(onCorrect).not.toHaveBeenCalled();
    expect(onInsert).toHaveBeenCalledTimes(1);
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'hdl', 1.4);
  });

  it('writes nothing over a row that replaced the one the cell expects', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('ldl', 2.8, '2024-03-01', 'their-correction')];
    const refused = await route([task('2024-03-01', { ldl: 3.4 }, { ldl: 'mine' })], history, onInsert, onCorrect);
    expect(refused).toEqual(new Map([[slotOf('2024-03-01', 'ldl'), 'changed']]));
    expect(onCorrect).not.toHaveBeenCalled();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('refuses a blood pressure as a pair when either half\'s slot changed', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('systolic_bp', 130, '2024-03-01', 'theirs')];
    const pair = task('2024-03-01', { systolic_bp: 120, diastolic_bp: 80 }, { systolic_bp: null, diastolic_bp: null });
    const refused = await route([pair], history, onInsert, onCorrect);
    expect(refused).toEqual(new Map([
      [slotOf('2024-03-01', 'systolic_bp'), 'changed'],
      [slotOf('2024-03-01', 'diastolic_bp'), 'changed'],
    ]));
    expect(onInsert).not.toHaveBeenCalled();
    expect(onCorrect).not.toHaveBeenCalled();
  });

  // US-03 AC4 (review of 2026-09-24, round 3): a save that partly lands
  // answers slot by slot, so the caller keeps only what was refused, and why.
  it('reports each refused slot with its reason; the rest land', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('invalid');
    const history = [m('ldl', 3.0, '2024-03-01', 'l1')];
    const tasks = [
      task('2024-03-01', { ldl: 12.93 }, { ldl: 'l1' }),
      task('2024-03-01', { hdl: 1.4 }),
      task('2024-02-01', { weight: 82 }),
    ];
    const refused = await route(tasks, history, onInsert, onCorrect);
    expect(refused).toEqual(new Map([[slotOf('2024-03-01', 'ldl'), 'invalid']]));
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'hdl', 1.4);
    expect(onInsert).toHaveBeenCalledWith('2024-02-01', 'weight', 82);
  });

  // US-03 AC3 (2026-09-22): re-entering the number already saved is not a
  // change. It writes nothing, asked in the unit it was typed in: 185 lbs
  // typed over a saved 84 kg (shown as 185 lbs) is the same reading, even
  // though the kilograms it converts to round differently. Codex R2
  // (2026-09-24, round 5): the unit is the typed one, carried with the task,
  // whatever the display shows by the time it is saved.
  it('writes nothing for a value that reads the same in the unit it was typed in', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn();
    const history = [m('weight', 84, '2024-03-01', 'w1'), m('ldl', 3.2, '2024-03-01', 'l1')];
    const typed185lbs = toCanonicalValue('weight', 185, 'conventional');
    const tasks = [
      task('2024-03-01', { weight: typed185lbs }, { weight: 'w1' }, 'conventional'),
      task('2024-03-01', { ldl: 3.2 }, { ldl: 'l1' }),
    ];
    const refused = await route(tasks, history, onInsert, onCorrect);
    expect(refused.size).toBe(0);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('still corrects a change the other unit would round away', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('ldl', 3.4, '2024-03-01', 'l1')]; // 3.4 mmol/L reads as 131 mg/dL
    const typed130 = toCanonicalValue('ldl', 130, 'conventional'); // also 3.4 mmol/L to one decimal
    await route([task('2024-03-01', { ldl: typed130 }, { ldl: 'l1' }, 'conventional')], history, onInsert, onCorrect);
    expect(onCorrect).toHaveBeenCalledWith('l1', typed130);
  });

  // The number typed is never rounded to decide whether it changed anything:
  // 3.24 over a saved 3.2 was dropped because both display as 3.2.
  it('corrects 3.24 typed over a saved 3.2 (US-03 AC3)', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('ldl', 3.2, '2024-03-01', 'l1')];
    await route([task('2024-03-01', { ldl: 3.24 }, { ldl: 'l1' })], history, onInsert, onCorrect);
    expect(onCorrect).toHaveBeenCalledWith('l1', 3.24);
  });

  // A safety net (US-03 AC3): a matrix never sends two values for one slot,
  // it shows them as an error. Should two arrive, the slot is written once,
  // with the later task's value, and nothing else in the save is lost.
  it('writes one value per day and metric: of two, the later task\'s', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn();
    const tasks = [
      task('2024-03-01', { ldl: 3.1 }),
      task('2024-03-01', { ldl: 3.4, hba1c: 5.4 }),
    ];
    const refused = await route(tasks, [], onInsert, onCorrect);
    expect(refused.size).toBe(0);
    expect(onInsert).toHaveBeenCalledTimes(2); // the writes run together, in no set order
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'ldl', 3.4);
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'hba1c', 5.4);
    expect(onCorrect).not.toHaveBeenCalled();
  });

  it('corrects a held slot named twice once, to the later value', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('ldl', 3.0, '2024-03-01', 'l1')];
    const tasks = [
      task('2024-03-01', { ldl: 3.1 }, { ldl: 'l1' }),
      task('2024-03-01', { ldl: 3.4 }, { ldl: 'l1' }),
    ];
    await route(tasks, history, onInsert, onCorrect);
    expect(onCorrect).toHaveBeenCalledTimes(1);
    expect(onCorrect).toHaveBeenCalledWith('l1', 3.4);
    expect(onInsert).not.toHaveBeenCalled();
  });

  it('reports a refused insert, so the caller keeps what was typed (US-03 AC4)', async () => {
    const onInsert = vi.fn().mockResolvedValue('error');
    const refused = await route([task('2024-03-01', { ldl: 3.2 })], [], onInsert, vi.fn());
    expect(refused).toEqual(new Map([[slotOf('2024-03-01', 'ldl'), 'error']]));
  });
});

// US-05 AC2: an Lp(a) cell is typed in a unit label (nmol/L, mg/dL or mg/L).
// "Changes nothing" compares the typed number and the saved one in that label.
describe('routeTasksToSaves — an Lp(a) cell typed in its own unit (US-05 AC2)', () => {
  const lpaTask = (value: number, unit: SaveTask['unit']): SaveTask => ({ date: '2024-03-01', values: { lpa: value }, expected: { lpa: 'l1' }, unit });

  it('310 mg/L over a saved 77 nmol/L (shown 308) is a correction', async () => {
    const onCorrect = vi.fn().mockResolvedValue('ok');
    await route([lpaTask(77.5, 'mg/L')], [m('lpa', 77, '2024-03-01', 'l1')], vi.fn(), onCorrect);
    expect(onCorrect).toHaveBeenCalledWith('l1', 77.5);
  });

  // mg/dL shows one decimal place: a saved 77 nmol/L reads 30.8, not 31.
  it('the shown number typed again writes nothing: 30.8 mg/dL over a saved 77 nmol/L', async () => {
    const onCorrect = vi.fn();
    const refused = await route([lpaTask(77, 'mg/dL')], [m('lpa', 77, '2024-03-01', 'l1')], vi.fn(), onCorrect);
    expect(onCorrect).not.toHaveBeenCalled();
    expect(refused.size).toBe(0);
  });

  it('31 mg/dL over a saved 77 nmol/L (shown 30.8) is a correction to 77.5', async () => {
    const onCorrect = vi.fn().mockResolvedValue('ok');
    await route([lpaTask(77.5, 'mg/dL')], [m('lpa', 77, '2024-03-01', 'l1')], vi.fn(), onCorrect);
    expect(onCorrect).toHaveBeenCalledWith('l1', 77.5);
  });
});

// US-02 AC8: a blood pressure saves only the right way up, judged on the pair
// the day would hold: the halves typed, else the halves saved.
describe('routeTasksToSaves: blood pressure the right way up (US-02 AC8)', () => {
  it('refuses an inverted pair as invalid and writes neither half', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const refused = await route([task('2024-03-01', { systolic_bp: 80, diastolic_bp: 120 })], [], onInsert, vi.fn());
    expect(onInsert).not.toHaveBeenCalled();
    expect([...refused]).toEqual([[slotOf('2024-03-01', 'systolic_bp'), 'invalid'], [slotOf('2024-03-01', 'diastolic_bp'), 'invalid']]);
  });

  it('refuses one half against the other half saved that day', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const history = [m('systolic_bp', 80, '2024-03-01', 'sys1')];
    const refused = await route([task('2024-03-01', { diastolic_bp: 120 })], history, onInsert, vi.fn());
    expect(onInsert).not.toHaveBeenCalled();
    expect(refused.get(slotOf('2024-03-01', 'diastolic_bp'))).toBe('invalid');
  });

  it('a weight on a day whose saved pair is inverted still saves', async () => {
    const onInsert = vi.fn().mockResolvedValue('ok');
    const history = [m('systolic_bp', 80, '2024-03-01', 'sys1'), m('diastolic_bp', 120, '2024-03-01', 'dia1')];
    const refused = await route([task('2024-03-01', { weight: 82 })], history, onInsert, vi.fn());
    expect(refused.size).toBe(0);
    expect(onInsert).toHaveBeenCalledWith('2024-03-01', 'weight', 82);
  });

  it('one half on a day already inverted is let through, as the record lets it through (review R8)', async () => {
    const onCorrect = vi.fn().mockResolvedValue('ok');
    const history = [m('systolic_bp', 80, '2024-03-01', 'sys1'), m('diastolic_bp', 120, '2024-03-01', 'dia1')];
    const refused = await route([task('2024-03-01', { systolic_bp: 125 }, { systolic_bp: 'sys1' })], history, vi.fn(), onCorrect);
    expect(refused.size).toBe(0);
    expect(onCorrect).toHaveBeenCalledWith('sys1', 125);
    // A typed pair is held to the rule whatever the day holds.
    const pair = task('2024-03-01', { systolic_bp: 90, diastolic_bp: 100 }, { systolic_bp: 'sys1', diastolic_bp: 'dia1' });
    expect([...(await route([pair], history, vi.fn(), onCorrect)).values()]).toEqual(['invalid', 'invalid']);
  });

  it('lowering both numbers corrects the bottom one first, so neither write alone inverts the pair', async () => {
    const calls: string[] = [];
    const onCorrect = vi.fn(async (id: string) => { calls.push(id); return 'ok' as const; });
    const history = [m('systolic_bp', 120, '2024-03-01', 'sys1'), m('diastolic_bp', 80, '2024-03-01', 'dia1')];
    const pair = task('2024-03-01', { systolic_bp: 70, diastolic_bp: 60 }, { systolic_bp: 'sys1', diastolic_bp: 'dia1' });
    expect((await route([pair], history, vi.fn(), onCorrect)).size).toBe(0);
    expect(calls).toEqual(['dia1', 'sys1']);
  });
});

