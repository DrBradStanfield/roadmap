// @vitest-environment jsdom
/**
 * US-07 AC6 (2026-10-14): under 18 the plan is one card, "This plan is built
 * for adults". It renders as a plan, not an empty state: the one card under
 * its group heading, no empty group, and the measured values still shown.
 * Amended 2026-10-14: the tiles keep the raw values and drop every adult
 * reading of them (BMI category, ideal body weight, protein target, eGFR, the
 * lipid, HbA1c and Lp(a) labels), leaving no empty box. With no birth year,
 * the medicine cards give way to one "Add your birth year" card.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { statTiles } from '@roadmap/health-core/stat-tiles';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { calculateHealthResults } from '@roadmap/health-core/calculations';

vi.mock('../lib/roadmap-data', () => ({
  getReportHtml: vi.fn(), sendGuestReport: vi.fn(), getReportEmailCaptured: () => false, markReportEmailCaptured: vi.fn(), getShownErase: () => 'erase-1',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('./FeedbackForm', () => ({ FeedbackForm: () => null }));
import { PlanHost as ResultsPanel } from '../testing/plan-host';

afterEach(cleanup);

describe('US-07 AC6: a plan holding only the adults-only card', () => {
  it('renders the one card under one heading, with no empty group and the values still shown', () => {
    // Ten years old on any clock.
    const results = calculateHealthResults({ heightCm: 150, sex: 'female', weightKg: 45, birthYear: new Date().getFullYear() - 10 });
    const { container } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} />);

    const cards = container.querySelectorAll('.suggestion-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].querySelector('.suggestion-title-text')?.textContent).toBe('This plan is built for adults');
    // Closed to its title (US-73 AC18); a press opens the whole description.
    expect(cards[0].querySelector('.suggestion-desc')).toBeNull();
    fireEvent.click(cards[0].querySelector('.suggestion-head')!);
    expect(cards[0].querySelector('.suggestion-desc')?.textContent).toContain('aged 18 and over');
    expect(container.querySelectorAll('[data-topic]')).toHaveLength(1); // one My health topic (US-62 AC17)
    expect(container.querySelector('.plan-empty-preview')).toBeNull();
    expect(container.querySelector('[data-topic="skin"], [data-topic="supplements"]')).toBeNull();
    // The record is untouched: the measured tiles still render.
    expect(Array.from(container.querySelectorAll('.stat-label')).map((l) => l.textContent)).toContain('BMI');
  });
});

describe('US-07 AC6: a minor\'s tiles hold values, not adult readings', () => {
  it('BMI, LDL, HbA1c and Lp(a) show their numbers with no status; ideal weight, protein and eGFR are gone; no box is empty', () => {
    // Ten years old on any clock: the widget computes age against today.
    const results = calculateHealthResults({
      heightCm: 150, sex: 'female', weightKg: 60, birthYear: new Date().getFullYear() - 10,
      ldlC: 4.9, hba1c: 50, lpa: 200, creatinine: 60,
    });
    const { container } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} />);

    const tiles = Array.from(container.querySelectorAll('.stat-card'));
    const byLabel = new Map(tiles.map((t) => [t.querySelector('.stat-label')?.textContent, t]));
    expect([...byLabel.keys()]).toEqual(['BMI', 'LDL cholesterol', 'Lp(a)', 'HbA1c']);
    expect(byLabel.get('BMI')?.querySelector('.stat-value')?.textContent).toBe('26.7');
    expect(byLabel.get('LDL cholesterol')?.querySelector('.stat-value')?.textContent).toBe('4.9 mmol/L');
    expect(byLabel.get('Lp(a)')?.querySelector('.stat-value')?.textContent).toBe('200 nmol/L');
    expect(byLabel.get('HbA1c')?.querySelector('.stat-value')?.textContent).toBe('50 mmol/mol');
    expect(container.querySelectorAll('.stat-status')).toHaveLength(0);
    for (const tile of tiles) {
      expect(tile.querySelector('.stat-value')?.textContent?.trim()).not.toBe('');
      expect(tile.querySelector('.stat-status')).toBeNull();
    }
  });

  it('an adult with the same values keeps every reading', () => {
    const results = calculateHealthResults({
      heightCm: 150, sex: 'female', weightKg: 60, birthYear: new Date().getFullYear() - 40,
      ldlC: 4.9, hba1c: 50, lpa: 200, creatinine: 60,
    });
    const { container } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} />);
    const labels = Array.from(container.querySelectorAll('.stat-label')).map((l) => l.textContent);
    expect(labels).toEqual(expect.arrayContaining(['BMI', 'Ideal body weight', 'Protein target', 'LDL cholesterol', 'eGFR', 'Lp(a)', 'HbA1c']));
    expect([...container.querySelectorAll('.stat-status')].map(s => s.parentElement?.querySelector('.stat-label')?.textContent)).toEqual(['Ideal body weight']);
  });
});

describe('US-07 AC6: with no birth year, one card in place of the medicines', () => {
  it('renders "Add your birth year" once, and no medication card', () => {
    const results = calculateHealthResults({ heightCm: 175, sex: 'male', weightKg: 115, waistCm: 115, ldlC: 4.9 }, 'si', {});
    const { container } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} />);
    const titles = Array.from(container.querySelectorAll('.suggestion-title-text')).map((t) => t.textContent);
    expect(titles.filter((t) => t === 'Add your birth year')).toHaveLength(1);
    expect(titles).not.toContain('Consider discussing a statin with your doctor');
    expect(titles).not.toContain('Consider discussing a GLP-1 medication with your doctor');
    const card = Array.from(container.querySelectorAll('.suggestion-title-text')).find((t) => t.textContent === 'Add your birth year')!;
    fireEvent.click(card.closest('.suggestion-head')!);
    expect(card.closest('.suggestion-subsection')?.querySelector('.suggestion-desc')?.textContent).toBe('Suggestions about medicines to discuss with your doctor need your age. Add your birth year to see them.');
    // An info card says no status on My health (US-62 AC18): no badge, no status word.
    expect(card.closest('.suggestion-card')!.querySelector('.mh-status, .suggestion-badge')).toBeNull();
  });
});


// Adversary R4 (2026-10-14): the reminders section offered a known minor
// "Turn on email health reminders" and the MicroVitamin mailing-list box.
describe('US-07 AC6: no reminders section for a known minor', () => {
  const section = <section data-testid="reminders">Turn on email health reminders</section>;

  it('a known minor sees no reminders section', () => {
    const results = calculateHealthResults({ heightCm: 150, sex: 'female', weightKg: 45, birthYear: new Date().getFullYear() - 10 });
    const { queryByTestId } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} remindersSection={section} />);
    expect(queryByTestId('reminders')).toBeNull();
  });

  it('an adult and an unknown age still see it', () => {
    for (const birthYear of [new Date().getFullYear() - 40, undefined]) {
      const results = calculateHealthResults({ heightCm: 150, sex: 'female', weightKg: 60, ...(birthYear ? { birthYear } : {}) });
      const { queryByTestId, unmount } = render(<ResultsPanel results={results} isValid tiles={results ? statTiles(results, { unitSystem: 'si' }) : []} remindersSection={section} />);
      expect(queryByTestId('reminders')).not.toBeNull();
      unmount();
    }
  });
});
