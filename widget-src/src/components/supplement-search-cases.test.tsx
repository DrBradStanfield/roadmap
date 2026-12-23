// @vitest-environment jsdom
import { afterEach, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import { checkTable } from '../lib/case-table.test-helpers';

const choices = vi.hoisted(() => ['Crème', 'Omega Blend', 'Omega  Plus', 'Mega']);
vi.mock('@roadmap/health-core/types', async importOriginal => ({
  ...await importOriginal<typeof import('@roadmap/health-core/types')>(),
  SUPPLEMENT_OPTIONS: choices.map(name => ({ key: name, name })),
}));
afterEach(cleanup);

it('US-06 AC33 lists matching supplement names in choice order', async () => {
  const { container, getByRole } = render(<SupplementsSection supplements={[]} onSupplementChange={vi.fn()} onSupplementDelete={vi.fn()} />);
  fireEvent.click(getByRole('button', { name: /^\+ Add (a|another) supplement$/ }));
  const box = container.querySelector<HTMLInputElement>('.supplement-add input')!;
  const rows = [
    ['case and substring', 'mEgA'], ['outer spaces', ' omega '], ['single space', 'a b'],
    ['double space', 'a  p'], ['missing space', 'aplus'], ['spaces only', '   '],
    ['composed accent', 'RÈM'], ['decomposed accent', 're\u0300m'], ['without accent', 'reme'],
  ];
  await checkTable('supplement-search', 'SupplementSearch', rows.map(([name, search]) => {
    fireEvent.change(box, { target: { value: search } });
    const buttons = container.querySelectorAll('.supplement-dropdown-item:not(.supplement-custom)');
    return { name, choices, search, expected: Array.from(buttons, button => button.textContent) };
  }));
});
