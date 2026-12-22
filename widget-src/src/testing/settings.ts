import { fireEvent } from '@testing-library/react';

// A phone keeps settings mounted in its hidden Account panel.
export function settingsShown(root: ParentNode = document): boolean {
  return [...root.querySelectorAll('.mh-settings')].some(s => !s.closest('[hidden]'));
}

export function openSettings(root: ParentNode = document): void {
  if (settingsShown(root)) return;
  const opener = root.querySelector<HTMLButtonElement>('button[aria-label="Settings"]')
    ?? [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(t => t.textContent === 'Account');
  if (!opener) throw new Error('No Settings button or Account tab on screen');
  fireEvent.click(opener);
}

export function closeSettings(root: ParentNode = document): void {
  const done = [...root.querySelectorAll<HTMLButtonElement>('.mh-settings button')].find(b => b.textContent === 'Done')
    ?? [...root.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(t => t.textContent === 'My health');
  if (!done) throw new Error('No Done button or My health tab on screen');
  fireEvent.click(done);
}

export function deleteButton(root: ParentNode = document): HTMLElement {
  openSettings(root);
  const button = [...root.querySelectorAll<HTMLElement>('button')].find(b => b.textContent?.trim() === 'Delete all my data');
  if (!button) throw new Error('Delete all my data is not in Settings');
  return button;
}
