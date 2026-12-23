
import { fireEvent, screen, waitFor } from '@testing-library/react';

export function showAllValues(): void {
  // A review hidden by the modal still holds its button.
  const button = screen.queryByRole('button', { name: /^Show all \d+$/, hidden: true });
  if (button) fireEvent.click(button);
}

const READ_STATUS = 'Read';

export function reasonFor(name: string): string | null {
  const items = [...document.querySelectorAll('.upload-list-files li, [aria-label="Files to check"] li')]
    .filter((li) => li.textContent!.startsWith(name));
  const reasons = items.map((li) => li.textContent!.slice(name.length).trim()).filter((r) => r && r !== READ_STATUS);
  return reasons.length ? reasons.join(' | ') : null;
}

export function notSaved(): { title: string; lines: string[] } | null {
  const section = document.querySelector('.upload-list-not-saved');
  return section && { title: section.querySelector('h4')!.textContent!, lines: [...section.querySelectorAll('li')].map((li) => li.textContent!) };
}

export async function findReviewValue(value: string): Promise<HTMLElement> {
  return (await findAllReviewValues(value))[0];
}

export async function findAllReviewValues(value: string): Promise<HTMLElement[]> {
  await screen.findByText(/^(\d+ files?\b|Everything here)/, { selector: '.review-summary' });
  // The list appears before all rows are ready. Rows come as each file is read.
  return waitFor(() => {
    showAllValues();
    return screen.getAllByDisplayValue(value);
  });
}
