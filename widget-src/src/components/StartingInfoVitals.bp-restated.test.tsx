// @vitest-environment jsdom
/**
 * US-02 AC21 (adversary F2): the chat restating a blood pressure the day already holds, as its boxes show it, changes
 * nothing on the web either: a device's 120.5/80 stated again as 120.5/80 or 121/80 types no draft and shows no clash;
 * the day's cell is highlighted. The same comparison as the iPhone's (health-core `sameAsTyped`). Synthetic values.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { MutableRefObject } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { StartingInfoVitals, type VitalsPrefillFn } from './StartingInfoVitals';
import { SAME_SLOT } from './MatrixInputCells';

afterEach(() => { cleanup(); localStorage.clear(); });

const DAY = '2026-09-01';
const row = (id: string, metricType: string, value: number): ApiMeasurement => ({
  id, metricType, value, recordedAt: `${DAY}T00:00:00.000Z`, createdAt: `${DAY}T00:00:00.000Z`, status: 'active', source: 'apple_health',
});

function grid() {
  const prefillRef: MutableRefObject<VitalsPrefillFn | null> = { current: null };
  render(
    <StartingInfoVitals vitalsHistory={[row('s', 'systolic_bp', 120.5), row('d', 'diastolic_bp', 80)]} unitSystem="si"
      onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4} prefillRef={prefillRef}
      plan={{ age: 50, idealBodyWeight: 73, heightCm: 178 }} unitOverrides={{}} onToggleFieldUnit={() => {}}/>,
  );
  const draft = () => [screen.getByLabelText('Systolic blood pressure'), screen.getByLabelText('Diastolic blood pressure')].map((b) => (b as HTMLInputElement).value);
  return { prefill: prefillRef, draft };
}

describe('US-02 AC21: a restated stored blood pressure is no change on the web', () => {
  it.each([120.5, 121])('a stored 120.5/80 stated as %s/80 types nothing and shows no clash', (said) => {
    const { prefill, draft } = grid();
    let keys: Array<string | null> = [];
    act(() => { keys = [prefill.current!('systolic_bp', said, 'si', DAY), prefill.current!('diastolic_bp', 80, 'si', DAY)]; });
    expect(keys).toEqual([`${DAY}.bp`, `${DAY}.bp`]);
    expect(draft()).toEqual(['', '']);
    expect(screen.queryByText(SAME_SLOT)).toBeNull();
  });

  it('a different number still goes into the draft, as before', () => {
    const { prefill, draft } = grid();
    act(() => { prefill.current!('systolic_bp', 122, 'si', DAY); });
    expect(draft()[0]).toBe('122');
  });
});
