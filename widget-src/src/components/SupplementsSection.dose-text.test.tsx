// @vitest-environment jsdom
/** US-06 AC32: the dose box keeps the text typed while it reads as the saved dose, and a dose saved from elsewhere
 *  replaces it. Synthetic supplements. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SupplementsSection } from './SupplementsSection';
import type { ApiSupplement } from '../lib/api-types';

afterEach(cleanup);

const row = (doseValue: number | null): ApiSupplement =>
  ({ id: 's-test', supplementKey: 'custom_test', supplementName: 'Test', doseValue, doseUnit: 'mg', status: 'active', startedAt: null, updatedAt: '2026-01-02T00:00:00.000Z' });

it('US-06 AC32: "2,5" is sent as 2.5; the typed text stays while it reads as the dose, and a new dose replaces it', () => {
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

it('US-06 AC32: a refused edit puts back the dose from before it, but never over a dose delivered since', () => {
  const onSupplementChange = vi.fn();
  const props = { onSupplementChange, onSupplementDelete: vi.fn() };
  const view = render(<SupplementsSection supplements={[row(25)]} {...props}/>);
  const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  fireEvent.change(box(), { target: { value: '5' } });
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 5, 'mg');
  view.rerender(<SupplementsSection supplements={[row(5)]} {...props}/>);
  fireEvent.change(box(), { target: { value: '5,' } });
  view.rerender(<SupplementsSection supplements={[row(5)]} {...props}/>);
  fireEvent.change(box(), { target: { value: '5,000' } });
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 25, 'mg');
  view.rerender(<SupplementsSection supplements={[row(25)]} {...props}/>);
  // A sync delivers 40 while the refused text shows; the next refused key leaves it.
  view.rerender(<SupplementsSection supplements={[row(40)]} {...props}/>);
  const calls = onSupplementChange.mock.calls.length;
  fireEvent.change(box(), { target: { value: '5,0001' } });
  expect(onSupplementChange).toHaveBeenCalledTimes(calls);
  expect(box().value).toBe('5,0001');
  expect(screen.getByRole('alert')).not.toBeNull();
});

it('US-06 AC32a: "1.000" puts back the dose from before the edit, but never over a dose delivered since', () => {
  const onSupplementChange = vi.fn();
  const props = { onSupplementChange, onSupplementDelete: vi.fn() };
  const view = render(<SupplementsSection supplements={[row(25)]} {...props}/>);
  const box = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  for (const typed of ['1', '1.', '1.0', '1.00']) {
    fireEvent.change(box(), { target: { value: typed } });
    view.rerender(<SupplementsSection supplements={[row(1)]} {...props}/>);
  }
  fireEvent.change(box(), { target: { value: '1.000' } });
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 25, 'mg');
  view.rerender(<SupplementsSection supplements={[row(25)]} {...props}/>);
  // A sync delivers 40 while the refused text shows; the next refused text with three digits after the mark leaves it.
  view.rerender(<SupplementsSection supplements={[row(40)]} {...props}/>);
  const calls = onSupplementChange.mock.calls.length;
  fireEvent.change(box(), { target: { value: '2.000' } });
  expect(onSupplementChange).toHaveBeenCalledTimes(calls);
  expect(box().value).toBe('2.000');
  expect(screen.getByRole('alert')).not.toBeNull();
});

it.each(['before', 'after'])('US-06 AC32a: a dose delivered %s the first refusal survives backspace and retyping', timing => {
  const onSupplementChange = vi.fn();
  const props = { onSupplementChange, onSupplementDelete: vi.fn() };
  const section = (dose: number) => <SupplementsSection supplements={[row(dose)]} {...props}/>;
  const view = render(section(25));
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  const type = (value: string) => fireEvent.change(box, { target: { value } });
  for (const value of ['1', '1.', '1.0', '1.00']) {
    type(value);
    view.rerender(section(1));
  }
  if (timing === 'before') view.rerender(section(40));
  onSupplementChange.mockClear();
  type('1.000');
  if (timing === 'after') {
    expect(onSupplementChange).toHaveBeenCalledWith('custom_test', 'Test', 25, 'mg');
    view.rerender(section(25));
    view.rerender(section(40));
  } else {
    expect(onSupplementChange).not.toHaveBeenCalled();
  }
  expect(box.value).toBe('1.000');
  type('1.00');
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 1, 'mg');
  view.rerender(section(1));
  type('1.000');
  expect(onSupplementChange).toHaveBeenLastCalledWith('custom_test', 'Test', 40, 'mg');
  expect(box.value).toBe('1.000');
  expect(screen.getByRole('alert')).not.toBeNull();
});

it('US-06 AC32: while the typed dose is refused, the unit cannot be saved onto the older dose', () => {
  render(<SupplementsSection supplements={[row(25)]} onSupplementChange={vi.fn()} onSupplementDelete={vi.fn()}/>);
  const unit = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Test dose unit' });
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  expect(unit().disabled).toBe(false);
  fireEvent.change(box, { target: { value: '9999999' } });
  expect(screen.getByRole('alert')).not.toBeNull();
  expect(unit().disabled).toBe(true);
  fireEvent.change(box, { target: { value: '30' } });
  expect(unit().disabled).toBe(false);
});

it('US-06 AC32: a recorded unit outside the menu shows, once', () => {
  const props = { onSupplementChange: vi.fn(), onSupplementDelete: vi.fn() };
  const view = render(<SupplementsSection supplements={[{ ...row(2), doseUnit: 'drops-test' }]} {...props}/>);
  const unit = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Test dose unit' });
  expect(unit().selectedOptions[0].textContent).toBe('drops-test');
  fireEvent.change(unit(), { target: { value: unit().value } });
  expect(props.onSupplementChange).not.toHaveBeenCalled();
  view.rerender(<SupplementsSection supplements={[row(2)]} {...props}/>);
  expect([...unit().options].filter(o => o.value === 'mg')).toHaveLength(1);
});

it('US-06 AC32: typing the saved dose back clears a refusal, even for a dose the box would not take afresh', () => {
  render(<SupplementsSection supplements={[row(0.125)]} onSupplementChange={vi.fn()} onSupplementDelete={vi.fn()}/>);
  const box = screen.getByRole<HTMLInputElement>('textbox', { name: 'Test dose' });
  fireEvent.change(box, { target: { value: '0.1250' } });
  expect(screen.getByRole('alert')).not.toBeNull();
  fireEvent.change(box, { target: { value: '0.125' } });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Test dose unit' }).disabled).toBe(false);
});
