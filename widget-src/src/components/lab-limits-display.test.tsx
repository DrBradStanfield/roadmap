// @vitest-environment jsdom
/**
 * US-12 AC20: a lab result printed as a limit ("< 10", "> 60") reads with its
 * symbol wherever the widget shows it, is coloured only when its bound
 * decides the grade, and sits off every trend line as a hollow dot.
 * LDL "< 1.5" mmol/L does not decide (the 1.4 target lies inside it);
 * Lp(a) "< 10" nmol/L does (every cutoff is at or above 10).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { LIMIT_NOT_GRADED } from '@roadmap/health-core/lab-limits';
import { type ApiMeasurement } from '@roadmap/health-core/mappings';

import { BloodTestTimeline } from './BloodTestTimeline';
import { turnFrom } from '../testing/matrix-gestures';
import { AdditionalLabRows } from './AdditionalLabRows';
import { NumericInputCell } from './NumericInputCell';
import type { ApiLabValue } from '../lib/api-types';

vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
afterEach(cleanup);

const row = (id: string, metricType: string, value: number, day: string, comparator?: ApiMeasurement['comparator']): ApiMeasurement =>
  ({ id, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: `${day}T00:00:00.000Z`, source: 'lab_import', ...(comparator ? { comparator } : {}) }) as ApiMeasurement;

const history = [
  row('l1', 'ldl', 2.8, '2026-06-01'),
  row('l2', 'ldl', 1.5, '2026-07-01', '<'),
  row('l3', 'ldl', 2.6, '2026-08-01'),
  row('a1', 'lpa', 10, '2026-07-01', '<'),
];

function timeline() {
  const view = render(
    <BloodTestTimeline bloodTestHistory={history} unitSystem="si" unitOverrides={{}} onToggleFieldUnit={turnFrom('si')}
      onSaveBatch={vi.fn().mockResolvedValue(new Map())} onCorrectValue={vi.fn().mockResolvedValue('ok')}
      isSaving={false} grading={{ sex: 'male' }} hasApiResponse/>,
  );
  const rowOf = (label: string) => [...view.container.querySelectorAll('.bt-row')]
    .find(r => r.querySelector('.bt-name-label')?.textContent === label) as HTMLElement;
  const savedCell = (label: string, text: string) => [...rowOf(label).querySelectorAll<HTMLElement>('.bt-cell-clickable')]
    .find(c => c.querySelector('.bt-value-num')?.textContent === text)!;
  return { view, rowOf, savedCell };
}

describe('US-12 AC20: the blood-test grid', () => {
  it('shows each limit with its symbol and colours it only when the bound decides', () => {
    const { savedCell } = timeline();
    const ldl = savedCell('LDL cholesterol', '< 1.5');
    expect(ldl).toBeTruthy();
    expect(ldl.querySelector('.bt-status-tick')!.className).toContain('bt-status-none');
    expect(ldl.getAttribute('title')).toContain(LIMIT_NOT_GRADED);
    expect(ldl.textContent).toContain(LIMIT_NOT_GRADED); // heard, as well as hovered
    const lpa = savedCell('Lp(a)', '< 10');
    expect(lpa).toBeTruthy();
    expect(lpa.querySelector('.bt-status-tick')!.className).toContain('bt-status-ok');
    expect(lpa.textContent).not.toContain(LIMIT_NOT_GRADED);
  });

  it('draws the limit as a hollow dot off the trend line', () => {
    const { rowOf } = timeline();
    const spark = rowOf('LDL cholesterol').querySelector('.bt-cell-trend svg')!;
    expect(spark.querySelectorAll('circle.bt-spark-limit')).toHaveLength(1);
    expect(spark.querySelector('circle.bt-spark-limit')!.getAttribute('fill')).toBe('none');
    // The line joins the two exact values only: one move, one line segment.
    const line = spark.querySelectorAll('path')[1].getAttribute('d')!;
    expect(line.match(/[ML]/g)).toEqual(['M', 'L']);
  });

  it('opens the correction editor on the bound as a plain number', () => {
    const { savedCell, view } = timeline();
    fireEvent.click(savedCell('LDL cholesterol', '< 1.5'));
    const input = view.container.querySelector('.bt-cell-correcting input') as HTMLInputElement;
    expect(input.value).toBe('1.5');
  });
});

describe('US-12 AC20: the additional lab rows', () => {
  it('shows a saved lab limit with its symbol', () => {
    const labs: ApiLabValue[] = [{
      id: 'v1', metricName: 'Made-up marker 7', value: 0.005, unit: 'U/L', referenceLow: 1, referenceHigh: 5,
      recordedAt: '2026-07-01T00:00:00.000Z', source: 'lab_import', createdAt: '2026-07-01T00:00:00.000Z', comparator: '<',
    }];
    const view = render(<AdditionalLabRows labValues={labs}/>);
    fireEvent.click(view.getByRole('button', { name: /Other tests/ }));
    // The bound as printed, not rounded to two places ("< 0.01" would be false).
    expect(view.container.querySelector('.bt-value-num')!.textContent).toBe('< 0.005');
  });
});

describe('US-12 AC20: an editable limit cell (the upload review)', () => {
  it('shows the symbol before the bound, graded only when it decides', () => {
    const view = render(<>
      <NumericInputCell metric="ldl" display="si" grading={{ sex: 'male' }} value="1.5" valueSI={1.5} comparator="<"
        onChange={() => {}} wrapperClass="a" ariaLabel="LDL"/>
      <NumericInputCell metric="lpa" display="si" grading={{ sex: 'male' }} value="10" valueSI={10} comparator="<"
        onChange={() => {}} wrapperClass="b" ariaLabel="Lp(a)"/>
    </>);
    const ldl = view.container.querySelector('.a')!;
    expect(ldl.querySelector('.bt-cell-limit')!.textContent).toBe('<');
    expect(ldl.querySelector('.bt-status-tick')!.className).toContain('bt-status-none');
    expect(ldl.getAttribute('title')).toBe(LIMIT_NOT_GRADED);
    const ldlInput = view.getByLabelText('LDL');
    const heard = ldlInput.getAttribute('aria-describedby')!.split(' ').map(id => document.getElementById(id)!.textContent);
    expect(heard).toEqual(['<', LIMIT_NOT_GRADED]);
    const lpa = view.container.querySelector('.b')!;
    expect(lpa.querySelector('.bt-status-tick')!.className).toContain('bt-status-ok');
  });
});
