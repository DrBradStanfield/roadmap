// @vitest-environment jsdom
/**
 * US-60 AC9 (lead M22 part (c)): My health's card draws its "why" control and its priority word from
 * health-core's plan-card-words, the table the iPhone's copy is pinned to (ios/engine/plan-card-words.test.ts).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { SuggestionCard } from './PlanCards';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
afterEach(cleanup);

const card = (priority: Suggestion['priority']): Suggestion => ({ id: `c-${priority}`, category: 'screening', priority, title: 'A step', description: '', reason: 'Because.' });

describe('US-60 AC9: the plan card words on the web', () => {
  it.each([
    ['urgent', 'Urgent'],
    ['attention', 'Next step'],
  ] as const)('a %s card is labelled "%s"', (priority, words) => {
    const view = render(<SuggestionCard suggestion={card(priority)} calm/>);
    expect(view.container.querySelector('.mh-status')?.textContent).toBe(words);
  });

  it('an info card has no label', () => {
    const view = render(<SuggestionCard suggestion={card('info')} calm/>);
    expect(view.container.querySelector('.mh-status')).toBeNull();
  });

  it('the evidence control reads "Why this suggestion?"', () => {
    const view = render(<SuggestionCard suggestion={card('info')} calm/>);
    expect(view.getByRole('button', { name: /Why this suggestion\?/ })).toBeTruthy();
  });
});
