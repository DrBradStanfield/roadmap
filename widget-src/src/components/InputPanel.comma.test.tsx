// @vitest-environment jsdom
/**
 * US-02 AC7, AC4c: text a box cannot read ("175,500") is not a clear: the saved value stays, the box says why, and
 * blur saves nothing. Only a truly empty box clears.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { fieldProps, myHealth } from '../testing/my-health-props';
import { openAboutYou } from '../testing/health-tool-harness';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);
// InputPanel reads the phone breakpoint (US-62 AC8); jsdom has no matchMedia. Desktop unless a test sets `phone`.
let phone = false;
vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width') ? phone : !phone, media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(() => { phone = false; });

const DONE = { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true };
/** The onboarding's weight box shows beside the height before the whole form opens (US-62 AC13). */
const WEIGHT_BOX = { stage: 1 as const, reached: 1 as const, fullForm: false, aboutYouLow: false };
const renderPanel = (onboarding: typeof DONE | typeof WEIGHT_BOX = DONE) => {
  const inputs = { sex: 'male' as const, heightCm: 180, birthYear: 1960, birthMonth: 1, weightKg: 80, psa: 2 };
  const onChange = vi.fn();
  const onScreeningChange = vi.fn();
  const scheduleLongitudinalSave = vi.fn();
  const onPsaCommit = vi.fn();
  const answered = vi.fn();
  const props = {
    ...myHealth({ settingsOpen: true }), // About you, low, sits in Settings (US-62 AC24)
    inputs, onChange, errors: {}, unitSystem: 'si' as const,
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
    onMedicationChange: vi.fn(), onScreeningChange, supplements: [], onSupplementChange: vi.fn(),
    screenings: [
      { id: 's1', screeningKey: 'prostate_discussion', value: 'will_screen', updatedAt: '' },
      { id: 's2', screeningKey: 'lung_smoking_history', value: 'former_smoker', updatedAt: '' },
      { id: 's3', screeningKey: 'lung_pack_years', value: '25', updatedAt: '' },
    ],
    onSupplementDelete: vi.fn(), onPsaCommit, scheduleLongitudinalSave, flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: true, onboarding: { ...onboarding, answered }, planBasis: { age: 66, screeningAge: 66 },
  };
  const view = render(<InputPanel {...(fieldProps(props) as unknown as Parameters<typeof InputPanel>[0])} />);
  openAboutYou(view.container); // About you is low, as rows; open each, so the height box shows (US-62 AC12)
  const box = (id: string) => view.container.querySelector<HTMLInputElement>(`#${id}`)!;
  const erase = () => view.rerender(<InputPanel {...(fieldProps({ ...props, shownErase: 'later' }) as unknown as Parameters<typeof InputPanel>[0])} />);
  return { ...view, box, erase, answered, onChange, onScreeningChange, onPsaCommit, scheduleLongitudinalSave };
};

const typeUnreadable = (input: HTMLInputElement) => fireEvent.change(input, { target: { value: '175,500' } });
const typeEmpty = (input: HTMLInputElement) => fireEvent.change(input, { target: { value: '' } });
const ASKS = 'Did you mean 175500 or 175.5?';
const callsFor = (fn: ReturnType<typeof vi.fn>, field: string) => fn.mock.calls.filter(([f]) => f === field);

describe('US-02 AC7: an unreadable number box is not a clear', () => {
  it.each(['heightCm', 'weightKg'])('%s: unreadable text keeps the saved value, says so, and blur saves nothing', field => {
    const p = renderPanel(field === 'weightKg' ? WEIGHT_BOX : DONE);
    const input = p.box(field);
    expect(input).not.toBeNull();
    typeUnreadable(input);
    // A typed weight is dropped, so no route can save it; a height is the record's own and is left alone.
    const dropped = field === 'weightKg' ? [['weightKg', undefined, 'si']] : [];
    expect(callsFor(p.onChange, field)).toEqual(dropped);
    expect(p.answered).not.toHaveBeenCalled();
    expect(p.getByText(ASKS)).toBeTruthy();
    fireEvent.blur(input);
    expect(p.scheduleLongitudinalSave).not.toHaveBeenCalled();
    expect(callsFor(p.onChange, field)).toEqual(dropped);
    expect(input.value).toBe('175,500');
    p.erase();
    expect([p.box(field).value, p.queryByText(ASKS)]).toEqual([field === 'weightKg' ? '80' : '180', null]); // the props' own value
  });

  // US-02 AC4b: the PSA box is a text box; its draft is dropped too, so no route can save the number typed before.
  it('psa: "175,500" stays, says so, and drops the number typed before', () => {
    const p = renderPanel();
    const input = p.box('psa-input');
    fireEvent.change(input, { target: { value: '175,500' } });
    fireEvent.blur(input);
    expect([input.value, p.getByText('Did you mean 175500 or 175.5?').id]).toEqual(['175,500', input.getAttribute('aria-describedby')]);
    expect(p.onChange.mock.calls).toEqual([['psa', undefined]]);
    expect(p.onPsaCommit.mock.calls).toEqual([[false]]);
    p.erase();
    expect([p.box('psa-input').value, p.queryByText(/^Did you mean/)]).toEqual(['2', null]); // the props' own value
  });

  it.each(['heightCm', 'weightKg', 'psa'])('%s: an emptied box clears', field => {
    const p = renderPanel(field === 'weightKg' ? WEIGHT_BOX : DONE);
    typeEmpty(p.box(field === 'psa' ? 'psa-input' : field));
    expect(callsFor(p.onChange, field).at(-1)!.slice(0, 2)).toEqual([field, undefined]);
    expect(p.queryByText('Enter a number')).toBeNull();
  });

  it('pack-years: unreadable text writes nothing and says so; an emptied box clears', () => {
    const p = renderPanel();
    const box = p.box('lung-pack-years');
    fireEvent.change(box, { target: { value: '175,500' } });
    fireEvent.blur(box);
    expect(p.onScreeningChange).not.toHaveBeenCalled();
    expect(p.getByText('That is not an answer this question offers.')).toBeTruthy();
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.blur(box);
    expect(p.onScreeningChange).toHaveBeenLastCalledWith('lung_pack_years', '');
  });
});

// US-62 AC12: on a phone, About you sits low; its height box keeps the same rule.
it('on a phone too, an unreadable height keeps the saved value', () => {
  phone = true;
  const p = renderPanel();
  expect(p.container.querySelector('.md-about-you #heightCm')).not.toBeNull();
  typeUnreadable(p.box('heightCm'));
  expect(callsFor(p.onChange, 'heightCm')).toEqual([]);
  expect(p.getByText(ASKS)).toBeTruthy();
});

it.each(['201', '250', '-1', '12.55', '1e2'])('US-25 AC8: pack-years keeps %s for editing and sends only the correction', value => {
  const p = renderPanel();
  const box = p.box('lung-pack-years');
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
  expect(p.onScreeningChange).not.toHaveBeenCalled();
  expect(box.value).toBe(value);
  expect(box.getAttribute('aria-invalid')).toBe('true');
  expect(box.getAttribute('aria-describedby')).toBe(p.getByText('That is not an answer this question offers.').id);
  fireEvent.change(box, { target: { value: '200' } });
  expect(box.hasAttribute('aria-invalid')).toBe(false);
  fireEvent.blur(box);
  expect(p.onScreeningChange.mock.calls).toEqual([['lung_pack_years', '200']]);
});

it('US-25 AC8: zero and a clear are distinct pack-years answers', () => {
  const p = renderPanel();
  const box = p.box('lung-pack-years');
  fireEvent.change(box, { target: { value: '25,0' } });
  fireEvent.blur(box);
  expect([p.onScreeningChange.mock.calls, box.value], 'the held 25 typed again').toEqual([[], '25']);
  for (const value of ['0', '250', '']) {
    fireEvent.change(box, { target: { value } });
    fireEvent.blur(box);
  }
  expect(p.onScreeningChange.mock.calls).toEqual([['lung_pack_years', '0'], ['lung_pack_years', '']]);
  expect(box.hasAttribute('aria-describedby')).toBe(false);
});
