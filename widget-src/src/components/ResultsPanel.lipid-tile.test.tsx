// @vitest-environment jsdom
// AC29 — show the supplied value with no grade or colour.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { cleanup, render } from '@testing-library/react';
import { calculateHealthResults } from '@roadmap/health-core/calculations';
import { toCanonicalValue, type UnitSystem } from '@roadmap/health-core/units';
import type { HealthInputs } from '@roadmap/health-core/types';

vi.mock('../lib/roadmap-data', () => ({
  getReportHtml: vi.fn(), sendGuestReport: vi.fn(), getReportEmailCaptured: () => false, markReportEmailCaptured: vi.fn(), getShownErase: () => 'erase-1',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./FeedbackForm', () => ({ FeedbackForm: () => null }));
import { PlanHost as ResultsPanel } from '../testing/plan-host';

afterEach(cleanup);

/** The lipid tiles for these lab values. */
function lipidTiles(values: Partial<HealthInputs>, unitSystem: UnitSystem = 'si') {
  const results = calculateHealthResults({ heightCm: 175, sex: 'male', ...values });
  const view = render(<ResultsPanel results={results} isValid tiles={statTiles(results, { unitSystem })} />);
  return Array.from(view.container.querySelectorAll('.stat-card'))
    .filter((c) => /LDL|Non-HDL|ApoB/.test(c.querySelector('.stat-label')?.textContent ?? ''));
}

describe('AC29 lipid tiles', () => {
  it.each([1.39, 1.4, 3.2, 3.37, 4.2])('LDL %s keeps the number only', ldlC => {
    const cards = lipidTiles({ ldlC });
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector('.stat-value')?.textContent).toContain('mmol/L');
    expect(cards[0].querySelector('.stat-status, [class*="status-"]')).toBeNull();
  });

  // One tile, for the plan's marker: ApoB, else non-HDL, else LDL
  it.each([
    [{ apoB: 0.6, totalCholesterol: 5.0, hdlC: 1.2, ldlC: 3.0 }, 'ApoB', '0.60 g/L'],
    [{ totalCholesterol: 5.0, hdlC: 1.2, ldlC: 3.0 }, 'Non-HDL cholesterol', '3.8 mmol/L'],
    [{ totalCholesterol: 5.0, ldlC: 3.0 }, 'LDL cholesterol', '3.0 mmol/L'],
  ])('%o shows the %s tile', (values, label, value) => {
    const tiles = lipidTiles(values);
    expect(tiles).toHaveLength(1);
    expect(tiles[0].querySelector('.stat-label')?.textContent).toBe(label);
    expect(tiles[0].querySelector('.stat-value')?.textContent).toBe(value);
  });

  it.each([0.49, 0.5])('ApoB %s shows the measurement without tiers', apoB => {
    const cards = lipidTiles({ apoB });
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector('.stat-value')?.textContent).toBe(apoB.toFixed(2) + ' g/L');
    expect(cards[0].querySelector('.stat-status')).toBeNull();
  });

  const tile = (values: Partial<HealthInputs>, unitSystem: UnitSystem) => {
    const card = lipidTiles(values, unitSystem)[0];
    return [card.querySelector('.stat-value')?.textContent, card.querySelector('.stat-status')?.textContent];
  };

  it.each([
    ['non-HDL 1.56 (3.76, 2.20)', { totalCholesterol: 3.76, hdlC: 2.2 }, 'si', ['1.56 mmol/L', undefined]],
    ['LDL 1.40 mmol/L in mg/dL', { ldlC: 1.4 }, 'conventional', ['55 mg/dL', undefined]],
    ['LDL 54 mg/dL in mmol/L', { ldlC: toCanonicalValue('ldl', 54, 'conventional') }, 'si', ['1.39 mmol/L', undefined]],
  ] as const)('%s', (_name, values, unitSystem, expected) => {
    expect(tile(values, unitSystem)).toEqual(expected);
  });
});
