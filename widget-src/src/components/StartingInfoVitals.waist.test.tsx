// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { UnitSystem } from '@roadmap/health-core/units';
import { StartingInfoVitals } from './StartingInfoVitals';

afterEach(() => { cleanup(); localStorage.clear(); });

function waistRow(cm: number, unit: UnitSystem) {
  const history: ApiMeasurement[] = [{
    id: 'w1', metricType: 'waist', value: cm, recordedAt: '2026-09-01T00:00:00.000Z', createdAt: '2026-09-01T00:00:00.000Z', status: 'active',
  }];
  const view = render(
    <StartingInfoVitals vitalsHistory={history} unitSystem={unit}
      onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4}
      unitOverrides={{}} onToggleFieldUnit={() => {}}/>,
  );
  const row = Array.from(view.container.querySelectorAll('.bt-row'))
    .find((r) => r.querySelector('.bt-name-label')?.textContent === 'Waist')!;
  return [
    row.querySelector('.bt-ref-label')?.textContent,
    row.querySelector('.bt-cell-value .bt-value-num')?.textContent,
    row.querySelector('.bt-cell-value .bt-status-tick')?.className,
  ];
}

describe('US-62 AC51: the desktop vitals table names its rows as My data and the iPhone do', () => {
  it('reads Weight, Waist, Blood pressure', () => {
    const view = render(
      <StartingInfoVitals vitalsHistory={[]} unitSystem="si"
        onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4}
        unitOverrides={{}} onToggleFieldUnit={() => {}}/>,
    );
    expect(Array.from(view.container.querySelectorAll('.bt-row .bt-name-label'), (label) => label.textContent))
      .toEqual(['Weight', 'Waist', 'Blood pressure']);
  });
});

describe('US-06 AC5: the waist shows its plain value without a grade', () => {
  it.each([
    [88.1, 'conventional', [undefined, '34.7', undefined]],
    [88.11, 'conventional', [undefined, '34.7', undefined]],
    [88, 'si', [undefined, '88', undefined]],
    [88.4, 'si', [undefined, '88', undefined]], // ratio 0.4966 rounds to 0.50
    [90, 'conventional', [undefined, '35.4', undefined]],
  ] as const)('%s cm shown in %s', (cm, unit, expected) => {
    expect(waistRow(cm, unit)).toEqual(expected);
  });
});
