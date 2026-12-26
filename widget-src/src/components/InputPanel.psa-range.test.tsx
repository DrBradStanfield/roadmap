// @vitest-environment jsdom
/**
 * US-35 AC17 — the PSA field keeps a value at and past the record's own ceiling
 * (Brad 2026-10-20: 10,000 ng/mL). HealthTool.typed-sign.test.tsx reads its range message on the page.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { fieldProps } from '../testing/my-health-props';


vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

afterEach(cleanup);
// InputPanel reads the phone breakpoint (US-62 AC8); jsdom has no matchMedia. Desktop unless a test sets `phone`.
let phone = false;
vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('max-width') ? phone : !phone, media: q, addEventListener() {}, removeEventListener() {} }));
afterEach(() => { phone = false; });

describe('US-35 AC17 — the PSA input', () => {
  const renderPanel = (unitSystem: 'si' | 'conventional', psa?: number, previousMeasurements: unknown[] = []) => {
    const inputs = { sex: 'male' as const, heightCm: 180, birthYear: 1960, birthMonth: 1, psa };
    const onChange = vi.fn();
    const props = {

      inputs, onChange, errors: {}, unitSystem,
      // The page's blood-test history holds every saved row, the newest among them.
      unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements, bloodTestHistory: previousMeasurements, vitalsHistory: [],
      labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
      onMedicationChange: vi.fn(), screenings: [{ id: 's1', screeningKey: 'prostate_discussion', value: 'will_screen', updatedAt: '' }],
      onScreeningChange: vi.fn(), supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
      scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
      hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: { age: 66, screeningAge: 66 },
    };
    const { container } = render(<InputPanel {...(fieldProps(props) as unknown as Parameters<typeof InputPanel>[0])} />);
    return { psa: container.querySelector<HTMLInputElement>('#psa-input'), onChange, container };
  };

  // US-12 AC20: a PSA printed as a limit reads with its symbol, its bound
  // as printed: "< 0.01", never a rounded "0.0".
  it('US-12 AC20: the previous PSA reads as its printed limit', () => {
    const saved = { id: 'p1', metricType: 'psa', value: 0.01, recordedAt: '2026-07-01T00:00:00.000Z', createdAt: '2026-07-01', source: 'lab_import', comparator: '<' };
    const { container } = renderPanel('si', undefined, [saved]);
    const previous = container.querySelector('button.previous-value');
    expect(previous?.textContent).toMatch(/^< 0\.01 ng\/mL · /);
  });

  // Brad 2026-10-20: 9,999 ng/mL is in range, 10,001 out. Since US-02 AC5's
  // 2026-11-02 amendment an out-of-range value is never silently wiped: it
  // stays with its error, and nothing saves it.
  it('keeps a PSA of 9,999, and keeps 10,001 too, when the field loses focus', () => {
    const kept = renderPanel('si', 9999);
    fireEvent.blur(kept.psa!);
    expect(kept.onChange).not.toHaveBeenCalledWith('psa', undefined);
    cleanup();
    const over = renderPanel('si', 10001);
    fireEvent.blur(over.psa!);
    expect(over.onChange).not.toHaveBeenCalledWith('psa', undefined);
  });
});

// US-62 AC12: on a phone the PSA field sits where it did. US-02 AC4b: a text box with the number keypad, named by its label.
it('on a phone the PSA input is a text box that asks for the decimal keypad', () => {
  phone = true;
  const onPsaCommit = vi.fn();
  const inputs = { sex: 'male' as const, heightCm: 180, birthYear: 1960, birthMonth: 1 };
  const props = {

    inputs, onChange: vi.fn(), errors: {}, unitSystem: 'si',
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [],
    labValues: [], onSaveBloodTestBatch: vi.fn(async () => new Map()), medications: [],
    onMedicationChange: vi.fn(), screenings: [{ id: 's1', screeningKey: 'prostate_discussion', value: 'will_screen', updatedAt: '' }],
    onScreeningChange: vi.fn(), onPsaCommit, supplements: [], onSupplementChange: vi.fn(), onSupplementDelete: vi.fn(),
    scheduleLongitudinalSave: vi.fn(), flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false,
    hasApiResponse: false, onboarding: { stage: 4 as const, reached: 4 as const, fullForm: true, aboutYouLow: true }, planBasis: { age: 66, screeningAge: 66 },
  };
  const { container, getByLabelText } = render(<InputPanel {...(fieldProps(props) as unknown as Parameters<typeof InputPanel>[0])} />);
  expect(container.querySelector('.psa-inline-row')).not.toBeNull(); // the phone layout is the one rendered
  const input = getByLabelText('PSA (ng/mL)');
  expect([input.id, input.getAttribute('type'), input.getAttribute('inputmode')]).toEqual(['psa-input', 'text', 'decimal']);
  fireEvent.change(input, { target: { value: '<5' } });
  expect([input.getAttribute('aria-invalid'), onPsaCommit.mock.calls], 'the record has not loaded').toEqual(['true', []]);
});
