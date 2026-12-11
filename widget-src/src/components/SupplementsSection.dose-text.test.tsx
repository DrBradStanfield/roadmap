// @vitest-environment jsdom
/** US-06 AC30: the dose box keeps the text typed while it reads as the saved dose, and a dose saved from elsewhere
 *  replaces it. Synthetic supplements. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

const row = (doseValue: number | null): ApiSupplement =>
  ({ id: 's-test', supplementKey: 'custom_test', supplementName: 'Test', doseValue, doseUnit: 'mg', status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' });

it('US-06 AC30: "2,5" is sent as 2.5; the typed text stays while it reads as the dose, and a new dose replaces it', () => {
  const onSupplementChange = vi.fn();
  const view = render(<SupplementsSection supplements={[row(25)]} onSupplementChange={onSupplementChange} onSupplementDelete={vi.fn()}/>);
  const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  fireEvent.change(box(), { target: { value: '2,5' } });
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 2.5, 'mg');
  view.rerender(<SupplementsSection supplements={[row(2.5)]} onSupplementChange={onSupplementChange} onSupplementDelete={vi.fn()}/>);
  expect(box().value).toBe('2,5');
  // A chat edit or another device's save: the typed text no longer reads as the dose, so the dose shows.
  view.rerender(<SupplementsSection supplements={[row(30)]} onSupplementChange={onSupplementChange} onSupplementDelete={vi.fn()}/>);
  expect(box().value).toBe('30');
  expect(screen.queryByRole('alert')).toBeNull();
});
