// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableDialogs } from '../testing/record-sheet';
import { confirmErase } from './confirm-erase';

describe('US-16 AC2a: delete confirmation', () => {
  beforeEach(() => {
    enableDialogs();
    vi.spyOn(HTMLDialogElement.prototype, 'close').mockImplementation(function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('Delete resolves true once and closes the dialog', async () => {
    const answered = vi.fn();
    const result = Promise.resolve(confirmErase()).then(answered);
    await new Promise(settled => setTimeout(settled));
    expect(answered).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await result;
    expect(answered).toHaveBeenCalledExactlyOnceWith(true);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('only Cancel takes initial focus', async () => {
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (this: HTMLDialogElement) {
      this.open = true;
      (this.querySelector<HTMLElement>('[autofocus]') ?? this.querySelector('summary'))?.focus();
    });
    const result = confirmErase();
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect([...document.querySelectorAll('dialog [autofocus]')]).toEqual([cancel]);
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(await result).toBe(false);
  });

  it('Escape resolves false', async () => {
    const result = confirmErase();
    fireEvent(screen.getByRole('dialog'), new Event('cancel'));
    expect(await result).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('a second open is refused and leaves the first dialog awaiting an answer', async () => {
    const first = confirmErase();
    expect(await confirmErase()).toBe(false);
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(await first).toBe(false);
    expect(document.querySelector('dialog')).toBeNull();
  });
});
