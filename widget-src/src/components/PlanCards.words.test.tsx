// @vitest-environment jsdom
// AC29 keeps the evidence control and removes priority words.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import type { Suggestion } from '@roadmap/health-core/types';
import { SuggestionCard } from './PlanCards';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
afterEach(cleanup);

const card = (priority: Suggestion['priority']): Suggestion => ({ id: `c-${priority}`, category: 'screening', priority, title: 'A step', description: '', reason: 'Because.' });

describe('US-60 AC9: the plan card words on the web', () => {
  it.each([
    ['urgent', 'Urgent'],
    ['attention', 'Next step'],
  ] as const)('a %s card omits "%s"', (priority, words) => {
    const view = render(<SuggestionCard suggestion={card(priority)}/>);
    expect(view.getByText('A step')).toBeTruthy();
    expect(view.container.textContent).not.toContain(words);
  });

  it('an info card has no label', () => {
    const view = render(<SuggestionCard suggestion={card('info')}/>);
    expect(view.getByText('A step')).toBeTruthy();
    expect(view.container.querySelector('.mh-status')).toBeNull();
  });

  it('US-73 AC18: links alone are headed Sources', () => {
    const suggestion = { ...card('info'), reason: '', references: [{ label: 'Study', url: 'https://example.org' }] };
    const view = render(<SuggestionCard suggestion={suggestion}/>);
    fireEvent.click(view.getByRole('button', { expanded: false }));
    expect(view.container.querySelector('.evidence-label')?.textContent).toBe('Sources');
  });

  it('the opened card heads its evidence "Why this suggestion?"', () => {
    const view = render(<SuggestionCard suggestion={card('info')}/>);
    expect(view.queryByText('Why this suggestion?')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'A step', expanded: false }));
    expect(view.getByText('Why this suggestion?')).toBeTruthy();
  });
});
