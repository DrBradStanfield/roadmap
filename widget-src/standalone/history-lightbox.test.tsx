// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { REMOTE_CHANGED_EVENT } from '../src/storage/roadmap-store';
import { HistoryLightboxHost } from './history-lightbox';

vi.mock('../src/lib/roadmap-data', () => ({ getShownErase: () => 'shown' }));
vi.mock('../src/components/history-chunk', () => ({ historyLazy: () => () => () => <p>Earlier measurements</p> }));

afterEach(cleanup);

it.each([
  ['another erase', 'new', false],
  ['an ordinary change', null, true],
  ['the erase already shown', 'shown', true],
] as const)('US-16 AC7: history after %s', (_, erase, stays) => {
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  render(<HistoryLightboxHost />);
  act(() => { window.dispatchEvent(new CustomEvent('hr:open-history')); });
  const dialog = screen.getByRole('dialog', { name: 'Your health history' });
  expect(dialog.textContent).toContain('Earlier measurements');
  act(() => { window.dispatchEvent(new CustomEvent(REMOTE_CHANGED_EVENT, { detail: { erase } })); });
  expect(screen.queryByRole('dialog')).toBe(stays ? dialog : null);
});
