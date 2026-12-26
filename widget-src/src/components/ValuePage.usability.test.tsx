// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { UnitSystem } from '@roadmap/health-core/units';
import { ValuePage } from './ValuePage';
import { readFileSync } from 'node:fs';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));
afterEach(() => { cleanup(); vi.useRealTimers(); });

function page(metric: 'ldl' | 'hba1c') {
  const onSave = vi.fn(async () => new Map());
  const onCorrect = vi.fn(async () => 'ok' as const);
  const toggle = vi.fn();
  function Page() {
    const [unit, setUnit] = useState<UnitSystem>('si');
    return <ValuePage subject={{ kind: 'core', metric }} history={[{ id: 'a', metricType: metric, value: 3, recordedAt: '2026-01-01', createdAt: '2026-01-01' }]}
      labValues={[]} tiles={[]} onOpen={vi.fn()} onClose={vi.fn()} dirtyRef={{ current: false }}
      ctx={{ unitOf: () => unit }} onToggleFieldUnit={field => {
        toggle(field);
        setUnit('conventional');
        return { from: unit, to: 'conventional' };
      }} onSave={onSave} onCorrect={onCorrect}/>;
  }
  render(<Page/>);
  return { onSave, onCorrect, toggle };
}

it.each([
  ['ldl', '130', 'Max 12.9 mmol/L', 'mg/dL', 'ldlC'],
  ['hba1c', '5,8', 'Min 9 mmol/mol', '%', 'hba1c'],
] as const)('US-03 AC8 keeps %s digits until Add', (metric, text, limit, label, field) => {
  const { toggle, onSave } = page(metric);
  const box = screen.getByRole('textbox');
  fireEvent.change(box, { target: { value: '10' } });
  expect(screen.queryByText(/^Is this in/)).toBeNull();
  fireEvent.change(box, { target: { value: text } });
  fireEvent.blur(box);
  expect(screen.getByText(limit)).toBeTruthy();
  expect(screen.getByText('Is this in ' + label + '?')).toBeTruthy();
  expect(toggle).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Change to ' + label }));
  expect(toggle).toHaveBeenCalledWith(field);
  expect(screen.getByDisplayValue(text)).toBe(box);
  expect(screen.queryByText(limit)).toBeNull();
  expect(screen.queryByText(/^Is this in/)).toBeNull();
  expect(onSave).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Add' }));
  expect(onSave).toHaveBeenCalledWith([expect.objectContaining({ unit: 'conventional' })], expect.any(String));
});

it.each(['Cancel', 'Save', 'Enter', 'outside'])('US-04 AC6 corrects once or discards on %s', async action => {
  vi.useFakeTimers();
  const { onCorrect } = page('ldl');
  fireEvent.click(screen.getByText('Correct'));
  const history = within(screen.getByRole('list'));
  const box = history.getByRole('textbox');
  fireEvent.change(box, { target: { value: '4' } });
  const button = history.getByRole('button', { name: action === 'Cancel' ? action : 'Save' });
  if (action === 'outside') fireEvent.blur(box);
  else {
    fireEvent.blur(box, { relatedTarget: button });
    fireEvent.focus(button);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(onCorrect).not.toHaveBeenCalled();
    if (action === 'Enter') {
      fireEvent.focus(box);
      fireEvent.keyDown(box, { key: 'Enter' });
    }
    fireEvent.click(button);
    fireEvent.blur(button);
  }
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(onCorrect).toHaveBeenCalledTimes(action === 'Cancel' ? 0 : 1);
  expect(history.queryByRole('textbox')).toBeNull();
});

it('US-62 AC8 gives the reading its own line only on narrow screens', () => {
  const css = readFileSync('widget-src/src/styles/my-data-rows.css', 'utf8');
  const style = document.createElement('style');
  document.head.append(style);
  const { container } = render(<div className="mh-banded"><button className="md-row md-row-pressure">
    <span className="md-row-name">Blood pressure</span><span className="md-row-trend"/><span className="md-row-reading">Reading</span>
  </button></div>);
  try {
    for (const width of [320, 195]) {
      style.textContent = css;
      style.textContent = Array.from(style.sheet!.cssRules).map(rule => rule instanceof CSSMediaRule
        ? Number(rule.media.mediaText.match(/max-width:\s*(\d+)/)?.[1]) >= width ? Array.from(rule.cssRules, r => r.cssText).join('\n') : ''
        : rule.cssText).join('\n');
      expect(getComputedStyle(container.querySelector('.md-row-reading')!).gridColumn).toBe(width === 195 ? '1 / -1' : '');
    }
  } finally { style.remove(); }
});

it('US-04 AC6 Cancel stops a pending save even if blur gave no focus target', async () => {
  vi.useFakeTimers();
  const { onCorrect } = page('ldl');
  fireEvent.click(screen.getByText('Correct'));
  const history = within(screen.getByRole('list'));
  const box = history.getByRole('textbox');
  fireEvent.change(box, { target: { value: '4' } });
  fireEvent.blur(box);
  fireEvent.click(history.getByRole('button', { name: 'Cancel' }));
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(onCorrect).not.toHaveBeenCalled();
  expect(history.queryByRole('textbox')).toBeNull();
});

it('US-04 AC6 gives a six-digit correction its own line above the error', () => {
  page('ldl');
  const style = document.createElement('style');
  style.textContent = readFileSync('widget-src/src/styles/my-data-rows.css', 'utf8');
  document.head.append(style);
  try {
    fireEvent.click(screen.getByText('Correct'));
    const history = within(screen.getByRole('list'));
    const box = history.getByRole('textbox');
    fireEvent.change(box, { target: { value: '123456' } });
    const error = history.getByText('Max 12.9 mmol/L');
    expect(box.getAttribute('aria-describedby')).toBe(error.id);
    expect(getComputedStyle(box.closest('.bt-cell-value')!).flexDirection).toBe('column');
    expect(getComputedStyle(box).minWidth).toBe('6ch');
    for (const name of ['Save', 'Cancel']) expect(getComputedStyle(history.getByRole('button', { name })).minHeight).toBe('44px');
  } finally { style.remove(); }
});

it('US-04 AC6 Escape on Save closes the editor, not the page', () => {
  page('ldl');
  fireEvent.click(screen.getByText('Correct'));
  const save = within(screen.getByRole('list')).getByRole('button', { name: 'Save' });
  // fireEvent returns false when the key was handled here.
  expect(fireEvent.keyDown(save, { key: 'Escape' })).toBe(false);
  expect(within(screen.getByRole('list')).queryByRole('textbox')).toBeNull();
});
