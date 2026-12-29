import { fireEvent, screen, within } from '@testing-library/react';
import { ERASE_TITLE } from '../lib/erase-copy';
import { enableDialogs } from './record-sheet';

export function answerErase(trigger: HTMLElement, answer: 'Delete' | 'Cancel') {
  enableDialogs();
  fireEvent.click(trigger);
  const dialog = screen.getByRole('dialog', { name: ERASE_TITLE });
  const button = within(dialog).getByRole('button', { name: answer });
  fireEvent.click(button);
}
