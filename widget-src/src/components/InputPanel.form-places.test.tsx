// @vitest-environment jsdom
/**
 * US-62 AC13: where the weight and the birth year sit, as the form's renders go
 * by. A weight typed in the onboarding stays beside the height for this visit;
 * otherwise it joins the vitals when the whole form opens. The birth year's
 * field, once shown, stays while the birth question does. Pinned render by
 * render before the panel's refs became one state.
 */
import { afterEach, expect, it, vi, describe } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { withForms } from '../testing/panel-forms';
import type { FormSlots } from './MyHealth';
import type { HealthInputs } from '@roadmap/health-core/types';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);

interface Step { inputs?: Partial<HealthInputs>; fullForm?: boolean; reached?: number; aboutYouLow?: boolean }

let slots: FormSlots | null = null;
const props = ({ inputs = {}, fullForm = false, reached = 1, aboutYouLow = false }: Step) => withForms({
  children: (form: FormSlots) => { slots = form; return form.aboutCard; },
  inputs, onChange: vi.fn(), errors: {}, unitSystem: 'si' as const,
  unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
  labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
  onMedicationChange: vi.fn(), onScreeningChange: vi.fn(), supplements: [], onSupplementChange: vi.fn(), screenings: [],
  onSupplementDelete: vi.fn(), scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
  hasApiResponse: true, planBasis: null, grading: {},
  onboarding: { stage: fullForm ? 4 : Math.min(reached, 3), reached, fullForm, aboutYouLow, profileLeft: () => false },
}) as unknown as Parameters<typeof InputPanel>[0];

/** Renders each step in turn on one panel; returns where the weight and the year sat after each. */
function run(steps: Step[]) {
  const seen: { weightInAbout: boolean; withoutWeight: boolean; year: boolean }[] = [];
  const view = render(<InputPanel {...props(steps[0])}/>);
  const look = () => seen.push({
    weightInAbout: !!view.container.querySelector('.about-card #weightKg'),
    withoutWeight: slots!.rows.withoutWeight,
    year: !!view.container.querySelector('#birthYear'),
  });
  look();
  for (const step of steps.slice(1)) { view.rerender(<InputPanel {...props(step)}/>); look(); }
  return seen;
}
const weightIn = (steps: Step[]) => run(steps).map(s => { expect(s.withoutWeight).toBe(s.weightInAbout); return s.weightInAbout; });
const yearIn = (steps: Step[]) => run(steps).map(s => s.year);

const H = { heightCm: 180 };
const HW = { heightCm: 180, weightKg: 80 };

describe('US-62 AC13: the weight beside the height', () => {
  it('sits beside the height in the onboarding, and joins the vitals when the form opens untyped', () => {
    expect(weightIn([{ inputs: H }, { inputs: H, fullForm: true }])).toEqual([true, false]);
  });

  it('typed in the onboarding, stays beside the height when the form opens, and when cleared to retype', () => {
    expect(weightIn([{ inputs: H }, { inputs: HW }, { inputs: HW, fullForm: true }, { inputs: H, fullForm: true }]))
      .toEqual([true, true, true, true]);
  });

  it('a weight already there on the first render counts once a second render sees it beside the height', () => {
    expect(weightIn([{ inputs: HW }, { inputs: HW, fullForm: true }])).toEqual([true, true]);
  });

  it('a weight there only when the form is already open never sat beside the height, so it stays with the vitals', () => {
    expect(weightIn([{ inputs: HW, fullForm: true }, { inputs: HW, fullForm: true }, { inputs: H, fullForm: true }])).toEqual([false, false, false]);
  });

  it('a weight that arrives in the same render the form opens counts: the box sat beside the height the render before', () => {
    expect(weightIn([{ inputs: H }, { inputs: HW, fullForm: true }, { inputs: H, fullForm: true }])).toEqual([true, true, true]);
  });

  it('About you low leaves the weight out of the card; back high, a typed weight returns beside the height', () => {
    expect(weightIn([{ inputs: H }, { inputs: HW }, { inputs: HW, fullForm: true, aboutYouLow: true }, { inputs: HW, fullForm: true }]))
      .toEqual([true, true, false, true]);
  });

  it('About you low on an untyped weight: back high with the form open, the weight stays with the vitals', () => {
    expect(weightIn([{ inputs: H }, { inputs: H, fullForm: true, aboutYouLow: true }, { inputs: HW, fullForm: true }])).toEqual([true, false, false]);
  });

  // Pinned as it is today: the typed weight is remembered for the panel's life, an erase included.
  it('typed, then an erase and a new onboarding: when the form opens again untyped, the weight still sits beside the height', () => {
    expect(weightIn([{ inputs: H }, { inputs: HW }, { inputs: HW, fullForm: true }, { inputs: {} }, { inputs: H }, { inputs: H, fullForm: true }]))
      .toEqual([true, true, true, true, true, true]);
  });
});

describe('US-62 AC13: the birth year field', () => {
  it('waits for the birth question, then for a month or year', () => {
    expect(yearIn([{ inputs: H, reached: 2 }, { inputs: H, reached: 3 }, { inputs: { ...H, birthMonth: 6 }, reached: 3 }])).toEqual([false, false, true]);
  });

  it('once shown, stays while the month and year are cleared to retype', () => {
    expect(yearIn([{ inputs: { ...H, birthMonth: 6 }, reached: 3 }, { inputs: H, reached: 3 }, { inputs: H, reached: 3 }])).toEqual([true, true, true]);
  });

  it('stays through the form opening, cleared or not', () => {
    expect(yearIn([{ inputs: { ...H, birthYear: 1970 }, reached: 3 }, { inputs: H, fullForm: true, reached: 4 }])).toEqual([true, true]);
  });

  it('the question going (an erase) starts it again: back, it waits for a month or year', () => {
    expect(yearIn([{ inputs: { ...H, birthYear: 1970 }, reached: 3 }, { inputs: {}, reached: 1 }, { inputs: H, reached: 3 }])).toEqual([true, false, false]);
  });

  it('with the whole form open, a year on record shows it from the first render', () => {
    expect(yearIn([{ inputs: { ...H, birthYear: 1970 }, fullForm: true, reached: 4 }])).toEqual([true]);
  });

  it('with the whole form open and no birth answer, it waits for one', () => {
    expect(yearIn([{ inputs: H, fullForm: true, reached: 4 }, { inputs: { ...H, birthMonth: 2 }, fullForm: true, reached: 4 }])).toEqual([false, true]);
  });
});
