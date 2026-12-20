// @vitest-environment jsdom
// US-73 AC25: a closed card whose text holds a safety line for a named group says "Read before starting" under its
// title, inside the button and its accessible name. Open, the line is gone: the whole text shows. A card without the
// mark never shows it, and a screening sheet's cards, drawn open, show none.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { computeRecordPlan } from '@roadmap/health-core/record-plan';
import { addLabEgfr, baseRecord } from '@roadmap/health-core/record-plan.fixtures';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { Suggestion } from '@roadmap/health-core/types';
import { PlanCardList } from './PlanCards';
import { NO_PLAN } from '../testing/my-health-props';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
afterEach(cleanup);

const NOW = new Date('2026-09-01T00:00:00Z');
const planCard = (file: RoadmapFile, id: string): Suggestion => computeRecordPlan(file, NOW)!.suggestions.find(s => s.id === id)!;

function drawn(cards: Suggestion[], shown = false) {
  const { container } = render(<PlanCardList cards={cards.map(s => ({ category: s.category, priority: s.priority, suggestions: [s] }))}
    ids={cards.map(s => `mh-card-${s.id}`)} plan={NO_PLAN} shown={shown}/>);
  return container;
}

describe('US-73 AC25: the caution line on a closed card (web)', () => {
  it('a closed K2 card says "Read before starting" under its title, in its button\'s name; opened, the line is gone', () => {
    const k2 = planCard(baseRecord(), 'supplement-vitamin-d3-k2');
    expect(k2.caution).toBe(true);
    const container = drawn([k2]);
    const head = within(container).getByRole('button', { name: /^Vitamin D3 and vitamin K2\s*Read before starting\s*Sources$/, expanded: false });
    expect(head.querySelector('.suggestion-head-text .suggestion-caution')?.textContent?.trim()).toBe('Read before starting');
    fireEvent.click(head);
    expect(container.querySelector('.suggestion-caution')).toBeNull();
    expect(container.textContent).not.toContain('Read before starting');
    expect(container.querySelector('.suggestion-desc')?.textContent).toBe(k2.description);
    fireEvent.click(within(container).getByRole('button', { expanded: true }));
    expect(container.querySelector('.suggestion-caution')?.textContent?.trim()).toBe('Read before starting');
  });

  it('a closed lipid-diet card says "Read before starting" under its title (owner\'s word 2026-12-21)', () => {
    const lipid = planCard(baseRecord(), 'lipid-diet');
    expect(lipid.caution).toBe(true);
    const container = drawn([lipid]);
    const head = within(container).getByRole('button', { name: /^Foods that lower cholesterol\s*Read before starting/, expanded: false });
    expect(head.querySelector('.suggestion-head-text .suggestion-caution')?.textContent?.trim()).toBe('Read before starting');
  });

  it('an unflagged card never shows it, closed or open', () => {
    const melatonin = planCard(baseRecord(), 'supplement-sleep');
    const container = drawn([melatonin, planCard(baseRecord(), 'low-salt')]);
    expect(container.textContent).not.toContain('Read before starting');
    for (const head of within(container).getAllByRole('button')) fireEvent.click(head);
    expect(container.textContent).not.toContain('Read before starting');
  });

  it('the protein card shows it only in the two reduced-kidney-function bands', () => {
    const shows = (file: RoadmapFile) => {
      const container = drawn([planCard(file, 'protein-target')]);
      const line = container.querySelector('.suggestion-caution') !== null;
      cleanup();
      return line;
    };
    expect(shows(baseRecord())).toBe(false);
    expect(shows(addLabEgfr(baseRecord(), 75))).toBe(false);
    expect(shows(addLabEgfr(baseRecord(), 50))).toBe(true);
    expect(shows(addLabEgfr(baseRecord(), 40))).toBe(true);
  });

  it('a screening sheet\'s cards, drawn open, show no mark', () => {
    const container = drawn([planCard(baseRecord(), 'supplement-omega3')], true);
    expect(container.textContent).not.toContain('Read before starting');
  });
});
