// @vitest-environment jsdom
/**
 * US-02 AC5a: an error shown under a box in About you's birth fields, the onboarding's weight or the prostate and lung
 * questions is tied to that box, as the matrices' cells do: the box is aria-invalid and its description is the error's
 * text, so a screen reader says why when the box is reached again. With no error, neither is set. Synthetic values.
 * The height boxes have the same tie from US-74 (HeightField.tsx); this PR does not change them, and the two height
 * cases below only check that About you's height still has it.
 */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, isInaccessible, render, screen, within } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { fieldProps, myHealth } from '../testing/my-health-props';
import { openAboutYou } from '../testing/health-tool-harness';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(cleanup);

const DONE = { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true };
/** The onboarding's weight box, beside the height, before the whole form opens (US-62 AC13). */
const WEIGHT_BOX = { stage: 1 as const, reached: 1 as const, fullForm: false, aboutYouLow: false };
const SAVED_WEIGHT = [{ id: 'w1', metricType: 'weight', value: 80, recordedAt: '2026-01-02T09:00:00.000Z', createdAt: '2026-01-02T09:00:00.000Z' }];

function renderPanel({ errors = {}, unitSystem = 'si', onboarding = DONE, previousMeasurements = [], weightKg = 80 }: {
  errors?: Record<string, string>; unitSystem?: 'si' | 'conventional'; onboarding?: typeof DONE | typeof WEIGHT_BOX;
  previousMeasurements?: unknown[]; weightKg?: number | null;
} = {}) {
  const inputs = onboarding === DONE ? { sex: 'male' as const, heightCm: 180, birthYear: 1960, birthMonth: 1, weightKg: weightKg ?? undefined, psa: 2 } : { heightCm: 180, weightKg: weightKg ?? undefined };
  const props = {
    ...myHealth({ settingsOpen: onboarding === DONE }),
    inputs, onChange: vi.fn(), errors, unitSystem,
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements, bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
    onMedicationChange: vi.fn(), onScreeningChange: vi.fn(), supplements: [], onSupplementChange: vi.fn(),
    screenings: [
      { id: 's1', screeningKey: 'prostate_discussion', value: 'will_screen', updatedAt: '' },
      { id: 's2', screeningKey: 'lung_smoking_history', value: 'former_smoker', updatedAt: '' },
      { id: 's3', screeningKey: 'lung_pack_years', value: '25', updatedAt: '' },
    ],
    onSupplementDelete: vi.fn(), onPsaCommit: vi.fn(), scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: true, onboarding, planBasis: { age: 66, screeningAge: 66 },
  };
  const view = render(<InputPanel {...(fieldProps(props) as unknown as Parameters<typeof InputPanel>[0])} />);
  if (onboarding === DONE) openAboutYou(view.container);
  return (id: string) => view.container.querySelector<HTMLInputElement>(`#${id}`)!;
}

/** The text a screen reader reads as the box's description: its aria-describedby targets, in order. */
const description = (el: Element) => (el.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean)
  .map(id => document.getElementById(id)?.textContent ?? `(missing #${id})`).join(' | ');
const invalid = (el: Element) => el.getAttribute('aria-invalid');

/** What a browser hands the handler for "175,500" in a type="number" box (US-02 AC7). */
const typeUnreadable = (input: HTMLInputElement) => {
  Object.defineProperty(input, 'validity', { configurable: true, value: { ...input.validity, badInput: true } });
  fireEvent.change(input, { target: { value: '' } });
};
const typeEmpty = (input: HTMLInputElement) => {
  Object.defineProperty(input, 'validity', { configurable: true, value: { ...input.validity, badInput: false } });
  fireEvent.change(input, { target: { value: '' } });
};

it('US-02 AC5a: with no error shown, no box is invalid or described', () => {
  const box = renderPanel();
  for (const id of ['birthMonth', 'birthYear', 'psa-input', 'lung-pack-years']) {
    expect([id, invalid(box(id)), description(box(id))]).toEqual([id, null, '']);
  }
});

it('US-74, not changed here: a height out of range is the cm box\'s description, and "Enter a number" when it cannot be read', () => {
  const none = renderPanel();
  expect([invalid(none('heightCm')), description(none('heightCm'))]).toEqual([null, '']);
  cleanup();
  const box = renderPanel({ errors: { heightCm: 'Height must be at least 50 cm' } });
  expect([invalid(box('heightCm')), description(box('heightCm'))]).toEqual(['true', 'Height must be at least 50 cm']);
  cleanup();
  const unread = renderPanel();
  typeUnreadable(unread('heightCm'));
  expect([invalid(unread('heightCm')), description(unread('heightCm'))]).toEqual(['true', 'Enter a number']);
});

it('US-74, not changed here: in feet and inches the height error describes both boxes', () => {
  const box = renderPanel({ errors: { heightCm: 'Height must be at most 250 cm' }, unitSystem: 'conventional' });
  for (const id of ['heightFeet', 'heightInches']) {
    expect([id, invalid(box(id)), description(box(id))]).toEqual([id, 'true', 'Height must be at most 250 cm']);
  }
});

function visibleErrorId(text: string) {
  const error = screen.getByText(text); // Must render exactly once.
  expect(isInaccessible(error)).toBe(false);
  expect(error.id).not.toBe('');
  expect(document.getElementById(error.id)).toBe(error);
  return error.id;
}

it('US-02 AC5a: matching birth errors describe both fields with one visible message', () => {
  const error = 'Check your birth date.';
  const box = renderPanel({ errors: { birthMonth: error, birthYear: error } });
  const errorId = visibleErrorId(error);
  expect(invalid(box('birthMonth'))).toBe('true');
  expect(invalid(box('birthYear'))).toBe('true');
  expect(box('birthMonth').getAttribute('aria-describedby')).toBe(errorId);
  expect(box('birthYear').getAttribute('aria-describedby')).toBe(errorId);
});

it.each<{ label: string; errors: Record<string, string> }>([
  { label: 'distinct errors', errors: { birthMonth: 'January 2090 is in the future, so it was not saved.', birthYear: 'Birth year must be after 1900' } },
  { label: 'month only', errors: { birthMonth: 'January 2090 is in the future, so it was not saved.' } },
  { label: 'year only', errors: { birthYear: 'Birth year must be after 1900' } },
])('US-02 AC5a: each birth field keeps its own error state ($label)', ({ errors }) => {
  const box = renderPanel({ errors });
  for (const id of ['birthMonth', 'birthYear']) {
    expect(invalid(box(id)), id).toBe(errors[id] ? 'true' : null);
    expect(box(id).getAttribute('aria-describedby'), id).toBe(errors[id] ? visibleErrorId(errors[id]) : null);
  }
});

it('US-02 AC5a: the onboarding\'s weight box carries its error; a cleared saved weight keeps only its note', () => {
  const box = renderPanel({ errors: { weightKg: 'Weight must be at least 20 kg' }, onboarding: WEIGHT_BOX });
  expect([invalid(box('weightKg')), description(box('weightKg'))]).toEqual(['true', 'Weight must be at least 20 kg']);
  cleanup();
  const unread = renderPanel({ onboarding: WEIGHT_BOX });
  typeUnreadable(unread('weightKg'));
  expect([invalid(unread('weightKg')), description(unread('weightKg'))]).toEqual(['true', 'Enter a number']);
  cleanup();
  const cleared = renderPanel({ onboarding: WEIGHT_BOX, previousMeasurements: SAVED_WEIGHT, weightKg: null }); // the box shows the saved 80
  typeEmpty(cleared('weightKg'));
  expect(invalid(cleared('weightKg'))).toBeNull();
  expect(cleared('weightKg').getAttribute('aria-describedby')).toBe('weight-still-counts');
  expect(description(cleared('weightKg'))).toMatch(/^Your plan still uses 80 kg from /);
});

// US-06 AC15b: every control LongitudinalField draws (InputPanel's weight box is its one caller) is named by the
// words on screen, in both unit systems. The tick shows only its icon, so its aria-label is its whole accessible name.
it.each([
  ['si', 'Weight kg', 'kg', 'Save weight'],
  ['conventional', 'Weight lbs', 'lbs', 'Save weight'],
] as const)('US-06 AC15b: in %s units the onboarding weight box, its unit pill and its save tick are named %j, %j, %j', (unitSystem, box, pill, tick) => {
  const field = renderPanel({ onboarding: WEIGHT_BOX, unitSystem })('weightKg').closest<HTMLElement>('.health-field')!;
  expect(within(field).getAllByRole('spinbutton').map(el => el.id)).toEqual(['weightKg']);
  expect(within(field).getByRole('spinbutton', { name: box }).id).toBe('weightKg');
  expect(within(field).getAllByRole('button')).toEqual([
    within(field).getByRole('button', { name: pill }), within(field).getByRole('button', { name: tick })]);
  const tickButton = within(field).getByRole('button', { name: tick });
  expect([tickButton.className, tickButton.getAttribute('aria-label')]).toEqual(['commit-tick-inline', tick]);
});

it('US-02 AC5a: the PSA box and the pack-years box carry their errors', () => {
  const box = renderPanel({ errors: { psa: 'PSA must be at most 10,000 ng/mL' } });
  expect([invalid(box('psa-input')), description(box('psa-input'))]).toEqual(['true', 'PSA must be at most 10,000 ng/mL']);
  fireEvent.change(box('lung-pack-years'), { target: { value: '1,234' } });
  expect([invalid(box('lung-pack-years')), description(box('lung-pack-years'))]).toEqual(['true', 'That is not an answer this question offers.']);
  cleanup();
  const unread = renderPanel();
  fireEvent.change(unread('psa-input'), { target: { value: '<5' } });
  expect([invalid(unread('psa-input')), description(unread('psa-input'))]).toEqual(['true', 'Enter a number']);
});
