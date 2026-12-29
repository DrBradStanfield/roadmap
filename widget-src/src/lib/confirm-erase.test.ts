// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enableDialogs } from '../testing/record-sheet';
import { confirmErase } from './confirm-erase';

describe('US-16 AC2a: delete confirmation', () => {
  beforeEach(enableDialogs);

  it('Delete resolves true once and closes the dialog', async () => {
    const answered = vi.fn();
    const result = Promise.resolve(confirmErase()).then(answered);
    expect(answered).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await result;
    expect(answered).toHaveBeenCalledExactlyOnceWith(true);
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
