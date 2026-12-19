// @vitest-environment jsdom
// Topic card IDs are unique and stable within the rendered list.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { cardIdAt, PlanCardList } from './PlanCards';

import { NO_PLAN } from '../testing/my-health-props';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

const s = (id: string, category: Suggestion['category'], priority: Suggestion['priority']): Suggestion => ({ id, category, priority, title: id, description: '' });
const card = (x: Suggestion) => ({ category: x.category, priority: x.priority, suggestions: [x] });

describe('US-09 AC7d: a card DOM id', () => {
  it('is the id at its place in the list', () => {
    expect([0, 1].map(i => cardIdAt(['mh-card-4', 'mh-card-7'], i))).toEqual(['mh-card-4', 'mh-card-7']);
  });

  it('throws in development when the list has no id for a card', () => {
    expect(() => cardIdAt(['mh-card-0'], 1)).toThrow('no DOM id for card 1 of 1');
    expect(() => render(<PlanCardList cards={[card(s('sleep', 'sleep', 'info'))]} ids={[]} plan={NO_PLAN}/>)).toThrow();
  });

  it('falls back to its place in the list in production, so the card still has an id', () => {
    vi.stubEnv('DEV', false);
    const { container } = render(<PlanCardList cards={[card(s('sleep', 'sleep', 'info')), card(s('exercise', 'exercise', 'info'))]} ids={['mh-card-3']} plan={NO_PLAN}/>);
    expect([...container.querySelectorAll('.mh-card')].map(el => el.id)).toEqual(['mh-card-3', 'mh-card-at-1']);
  });

  it('keeps the title and suggestion key out of the rendered id', () => {
    const { container } = render(<PlanCardList cards={[card(s('fiber', 'nutrition', 'info'))]} ids={['mh-card-0-1']} plan={NO_PLAN}/>);
    expect(container.querySelector('#mh-card-0-1')?.textContent).toContain('fiber');
  });
});
