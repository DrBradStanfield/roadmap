// @vitest-environment jsdom
// Owner's rulings 2026-12-21 (US-73 AC24, AC18): every topic's suggestion cards are one component with one look. A run
// of cards of one category and priority is one card, its suggestions rows divided by a line, and no card carries an
// icon. A row is closed to its title, "Sources" and the chevron; a press opens the whole description and the rest.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { PlanCardList, SuggestionCard } from './PlanCards';
import { trackProductEvent } from '../lib/server-api';
import { NO_PLAN } from '../testing/my-health-props';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
afterEach(() => { cleanup(); vi.mocked(trackProductEvent).mockClear(); });

const s = (id: string, category: Suggestion['category'], extra: Partial<Suggestion> = {}): Suggestion =>
  ({ id, category, priority: 'info', title: `${id} title`, description: `${id} text`, reason: 'Because.',
    references: [{ label: 'A source', url: 'https://example.org/a' }], ...extra });
const card = (x: Suggestion) => ({ category: x.category, priority: x.priority, suggestions: [x] });

function drawn(cards: Suggestion[]) {
  const { container } = render(<PlanCardList cards={cards.map(card)} ids={cards.map(c => `mh-card-${c.id}`)} plan={NO_PLAN}/>);
  return container;
}

const skin = [s('moisturizer', 'skin'), s('sunscreen', 'skin')];
const supplements = [s('creatine', 'supplements'),
  s('omega3', 'supplements')];

describe('US-73 AC24: one suggestion card on the web', () => {
  it.each([['Skin', skin], ['Supplements', supplements]] as const)('%s draws its cards as one card of rows', (_, cards) => {
    const container = drawn([...cards]);
    const outer = container.querySelectorAll(':scope > .suggestion-card');
    expect(outer).toHaveLength(1);
    expect(outer[0].className).toBe('suggestion-card suggestion-card--calm');
    const rows = [...outer[0].querySelectorAll('.suggestion-subsection')];
    expect(rows.map(r => r.querySelector('.suggestion-title-text')?.textContent)).toEqual(cards.map(c => c.title));
    // Each card keeps its own DOM id (US-09 AC7d) inside the one card.
    expect([...outer[0].querySelectorAll('.mh-card')].map(el => el.id)).toEqual(cards.map(c => `mh-card-${c.id}`));
  });

  it('a Skin row and a Supplements row are the same component, with the same classes and no icon', () => {
    const classes = (cards: Suggestion[]) => {
      const container = drawn(cards);
      const rows = [...container.querySelectorAll('.suggestion-subsection')];
      for (const row of rows) {
        const icons = row.querySelectorAll('svg, img, .section-icon, [data-icon]');
        expect(icons).toHaveLength(1);
        expect(icons[0].matches('.suggestion-head > svg.mh-chevron[aria-hidden="true"]')).toBe(true);
      }
      const result = rows.map(r => r.className);
      cleanup();
      return result;
    };
    const skinRows = classes(skin);
    expect(skinRows[0]).toBe('suggestion-subsection');
    expect(classes(supplements)).toEqual(skinRows);
  });

  // US-80: the web's plan cards carry no product block; the Supplements list holds the products
  // (SupplementsSection.suggested.test.tsx). A row's children stay inside its own opened row.
  it('a row\'s extra content is part of the same row, shown once it is opened', () => {
    const { container } = render(<SuggestionCard suggestion={supplements[0]}><p className="row-extra">Extra</p></SuggestionCard>);
    expect(container.querySelector('.row-extra')).toBeNull();
    fireEvent.click(within(container).getByRole('button', { name: /^creatine title/ }));
    expect(container.querySelector('.row-extra')!.closest('.suggestion-subsection')?.querySelector('.suggestion-title-text')?.textContent).toBe('creatine title');
  });

  it('a change of category or priority starts a new card, in order', () => {
    const container = drawn([s('fiber', 'nutrition'), s('protein', 'nutrition'), s('walk', 'exercise'),
      s('check', 'exercise', { priority: 'attention' })]);
    const outer = [...container.querySelectorAll(':scope > .suggestion-card')];
    expect(outer.map(c => [...c.querySelectorAll('.suggestion-title-text')].map(t => t.textContent)))
      .toEqual([['fiber title', 'protein title'], ['walk title'], ['check title']]);
  });

  it.each([['Skin', skin], ['Supplements', supplements]] as const)('%s: closed by default to the title and "Sources"; a press opens all of it, a second closes it', (_, cards) => {
    const container = drawn([...cards]);
    const first = cards[0];
    // Closed: the title, the Sources mark and the chevron; none of the description.
    expect(container.textContent).not.toContain(first.description);
    expect(container.querySelector('.suggestion-desc, .evidence-content')).toBeNull();
    const head = within(container).getByRole('button', { name: new RegExp(`^${first.title}`), expanded: false });
    expect(head.querySelector('.suggestion-sources')?.textContent).toBe('Sources');
    fireEvent.click(head);
    const row = head.closest('.suggestion-subsection')!;
    expect(head.getAttribute('aria-expanded')).toBe('true');
    expect(row.querySelector('.suggestion-desc')?.textContent).toBe(first.description);
    expect(row.querySelector('.evidence-reason')?.textContent).toBe('Because.');
    expect([...row.querySelectorAll('.evidence-refs a')].map(a => a.getAttribute('href'))).toEqual(['https://example.org/a']);
    // Each row opens on its own: the next stays closed.
    expect(container.querySelectorAll('.suggestion-open')).toHaveLength(1);
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(row.querySelector('.suggestion-desc, .evidence-content')).toBeNull();
  });

  it('US-73 AC26 a short tip shows in full without a disclosure', () => {
    const container = drawn([s('plain', 'sleep', { reason: undefined, references: undefined })]);
    expect(container.querySelector('button, .mh-chevron, .suggestion-sources')).toBeNull();
    expect(container.querySelector('.suggestion-title-text')?.textContent).toBe('plain title');
    expect(container.querySelector('.suggestion-desc')?.textContent).toBe('plain text');
    expect(container.querySelector('.evidence-content')).toBeNull();
  });

  it('asks for suggestion_opened, the name alone, when a card opens: never on render or close (trackProductEvent sends it once per tab)', () => {
    const container = drawn([s('moisturizer', 'skin'), s('omega3', 'supplements')]);
    const opened = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'suggestion_opened');
    expect(opened()).toEqual([]);
    const head = within(container).getByRole('button', { name: /^moisturizer title/ });
    fireEvent.click(head);
    expect(opened()).toEqual([['suggestion_opened']]);
    fireEvent.click(head);
    expect(opened()).toHaveLength(1);
    fireEvent.click(within(container).getByRole('button', { name: /^omega3 title/ }));
    expect(opened()).toEqual([['suggestion_opened'], ['suggestion_opened']]);
  });

  it('is a disclosure: the heading holds the button, which holds the title, the Sources mark and the chevron', () => {
    const container = drawn([s('moisturizer', 'skin')]);
    const heading = within(container).getByRole('heading', { level: 4, name: /^moisturizer title/ });
    const button = heading.querySelector('button.suggestion-head')!;
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect([...button.children].map(c => c.getAttribute('class'))).toEqual(['suggestion-title-text', 'suggestion-sources', 'mh-chevron']);
  });

  it('drawn `shown` (a screening sheet): open with no press, no control and no event', () => {
    const { container } = render(<PlanCardList cards={[card(s('colorectal-start', 'screening'))]} ids={['mh-test-0']} plan={NO_PLAN} shown/>);
    expect(container.querySelector('.suggestion-desc')?.textContent).toBe('colorectal-start text');
    expect(container.querySelector('.evidence-reason')?.textContent).toBe('Because.');
    expect(container.querySelector('button')).toBeNull();
    expect(vi.mocked(trackProductEvent)).not.toHaveBeenCalled();
  });
});
