// @vitest-environment jsdom
/** US-06 AC36: the web's add search draws the rows health-core's supplementSearchOptions returns, in its order: the
 *  matches first, then the typed name last. The second test hands the section a reversed answer, so a web that
 *  ordered or filtered the rows itself fails. Synthetic names. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import * as sheet from '@roadmap/health-core/supplement-sheet';

const answer = vi.hoisted(() => ({ reversed: false }));
vi.mock('@roadmap/health-core/supplement-sheet', async (original) => {
  const real = await original<typeof import('@roadmap/health-core/supplement-sheet')>();
  return {
    ...real,
    supplementSearchOptions: vi.fn((...args: Parameters<typeof real.supplementSearchOptions>) => {
      const found = real.supplementSearchOptions(...args);
      return answer.reversed ? { ...found, options: [...found.options].reverse() } : found;
    }),
  };
});
afterEach(() => { cleanup(); answer.reversed = false; });

function rows(text: string) {
  const { container, getByRole } = render(<SupplementsSection supplements={[]} onSupplementChange={vi.fn()} onSupplementDelete={vi.fn()}/>);
  fireEvent.click(getByRole('button', { name: /^\+ Add (a|another) supplement$/ }));
  fireEvent.change(container.querySelector<HTMLInputElement>('.supplement-add input')!, { target: { value: text } });
  return [...container.querySelectorAll('.supplement-dropdown-item')].map((b) => b.textContent);
}

it('US-06 AC36: the matches come first, in list order, and the typed name last', () => {
  const drawn = rows('mag');
  expect(drawn.at(-1)).toBe('+ Add "mag"');
  expect(drawn.slice(0, -1).length).toBeGreaterThan(0);
  const { options } = vi.mocked(sheet.supplementSearchOptions).mock.results.at(-1)!.value as ReturnType<typeof sheet.supplementSearchOptions>;
  expect(drawn).toEqual(options.map((o) => (o.kind === 'choice' ? o.choice.name : `+ Add "${o.name}"`)));
});

it('US-06 AC36: the web draws the order the shared function returns, not its own', () => {
  answer.reversed = true;
  const drawn = rows('mag');
  expect(drawn[0]).toBe('+ Add "mag"');
});
