// @vitest-environment jsdom
/**
 * US-02 AC21: the chat's blood pressure on a day the table already holds goes into the draft as the cells hold it,
 * the whole mmHg (`typedText`), both halves, as before this rule. One half corrected saves the pair; the same pair
 * again writes nothing (the save's `sameAsSaved`, as on main; no words are shown); a held 120.5/80 with the chat's
 * 121/85 saves 121/85, correcting the diastolic only. What a save writes is read through the real save rule (`routeTasksToSaves`). Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { routeTasksToSaves, type Refused, type SaveTask } from '../lib/matrix-save';
import { noteDevicePage } from '../lib/storage';
import { StartingInfoVitals, type VitalsPrefillFn } from './StartingInfoVitals';

noteDevicePage();
afterEach(() => { cleanup(); localStorage.clear(); });

const DAY = '2026-09-01';
const row = (id: string, metricType: string, value: number): ApiMeasurement => ({
  id, metricType, value, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: `${DAY}T00:00:00.000Z`, status: 'active',
});

/** The table holding `sys`/`dia` on DAY, the chat's pair prefilled for DAY, then Enter. */
async function restated(held: [number, number], said: [number, number]) {
  const prefill: MutableRefObject<VitalsPrefillFn | null> = { current: null };
  const onSave = vi.fn(async (_tasks: SaveTask[]): Promise<Refused> => new Map());
  const history = [row('s', 'systolic_bp', held[0]), row('d', 'diastolic_bp', held[1])];
  const view = render(
    <StartingInfoVitals vitalsHistory={history} unitSystem="si"
      onSave={onSave} onCorrectValue={vi.fn()} formStage={4} prefillRef={prefill}
      plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }} unitOverrides={{}} onToggleFieldUnit={() => {}}/>,
  );
  act(() => { prefill.current!('systolic_bp', said[0], 'si', DAY); prefill.current!('diastolic_bp', said[1], 'si', DAY); });
  const draft = view.container.querySelector('.bt-cell-draft .bt-vitals-bp-inputs')!.parentElement as HTMLElement;
  const [sys, dia] = [...draft.querySelectorAll('input')];
  const typed = [sys.value, dia.value];
  fireEvent.keyDown(dia, { key: 'Enter' });
  await act(async () => { await Promise.resolve(); });
  const shown = [...draft.querySelectorAll('.bt-input-error-text')].map(e => e.textContent);
  const saved = onSave.mock.calls.flatMap(([tasks]) => tasks.map((t) => t.values));
  // What the save writes, by the real rule over the held rows: each write as [what, value(s)].
  const writes: Array<[string, ...number[]]> = [];
  for (const [tasks] of onSave.mock.calls) {
    await routeTasksToSaves(tasks, history, async (_d, m, v) => { writes.push([`insert ${m}`, v]); return 'ok'; },
      async (id, v) => { writes.push([`correct ${id}`, v]); return 'ok'; }, async (_d, a, b) => { writes.push(['pair', a, b]); return 'ok'; });
  }
  return { typed, saved, shown, writes };
}

describe('US-02 AC21: the chat\'s blood pressure on a day the table holds', () => {
  it('one half corrected (120/80 held, 120/85 said) types both halves and saves the pair', async () => {
    const { typed, saved, writes } = await restated([120, 80], [120, 85]);
    expect(typed).toEqual(['120', '85']);
    expect(saved).toEqual([{ systolic_bp: 120, diastolic_bp: 85 }]);
    expect(writes).toEqual([['correct d', 85]]);
  });

  it('the same pair again (120/80 held and said) writes nothing and shows no words', async () => {
    const { typed, shown, writes } = await restated([120, 80], [120, 80]);
    expect(typed).toEqual(['120', '80']);
    expect(writes).toEqual([]);
    expect(shown).toEqual([]);
  });

  // The systolic 121 is the held 120.5 as its cell shows it, so the save's `sameAsSaved` leaves that row as it is: the
  // pair saved reads 121/85, the systolic still stored as 120.5, as the iPhone's chat leaves it (`sameAsTyped`).
  it('a held 120.5/80 with the chat\'s 121/85 saves 121/85, the systolic row left as it was', async () => {
    const { typed, saved, writes } = await restated([120.5, 80], [121, 85]);
    expect(typed).toEqual(['121', '85']);
    expect(saved).toEqual([{ systolic_bp: 121, diastolic_bp: 85 }]);
    expect(writes).toEqual([['correct d', 85]]);
  });
});
