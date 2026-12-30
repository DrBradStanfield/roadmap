// @vitest-environment jsdom
/** US-07 AC1p on the page: the card sits on the screening's own row, and a tap opens the sheet that asks for the follow-up. */
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react';
import { flushRoadmapStore, getShownErase, saveScreening } from '../lib/roadmap-data';
import { seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });

const TEXT = 'You recorded this result as abnormal. Add whether a follow-up is booked or done.';
it.each([
  ['colorectal', /colorectal/i, 'colorectal_method', 'fit_annual', 'abnormal', 'Add what happened after your FIT test'],
  ['breast', /breast/i, 'breast_frequency', 'annual', 'abnormal', 'Add what happened after your mammogram'],
  ['cervical', /cervical/i, 'cervical_method', 'hpv_every_5yr', 'abnormal', 'Add what happened after your HPV test'],
  ['lung', /lung/i, 'lung_screening', 'annual_ldct', 'abnormal', 'Add what happened after your low-dose CT'],
  ['dexa', /bone density/i, 'dexa_screening', 'dexa_scan', 'osteoporosis', 'Add what happened after your DEXA scan'],
])('%s: the row says it, a tap opens the question, "Not yet organized" keeps it, a booking ends it', async (id, button, method, value, result, title) => {
  await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1960, birthMonth: 1 }, [['weight', 70]]);
  const smoked = id === 'lung' ? [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']] : [];
  for (const [key, answer] of [...smoked, [method, value], [`${id}_last_date`, '2025-01'], [`${id}_result`, result]]) await saveScreening(key, answer, getShownErase());
  await flushRoadmapStore();
  const { container, findByRole } = render(<HealthTool />);
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  const row = await findByRole('button', { name: button });
  expect(row.textContent).toContain(title);
  expect(container.textContent!.split(title)).toHaveLength(2); // once on the page
  fireEvent.click(row);
  const status = () => container.querySelector<HTMLSelectElement>(`dialog select#${id}_followup_status, dialog select#${id}-followup-status`);
  await waitFor(() => expect(status()).not.toBeNull());
  const sheet = within(container.querySelector('dialog')!);
  expect([sheet.getByText(title), sheet.getByText(TEXT)]).toHaveLength(2);
  expect(sheet.queryByText('Why this suggestion?')).toBeNull();
  const answer = async (value: string) => {
    fireEvent.change(status()!, { target: { value } });
    await wait(1200);
    await act(async () => { await flushRoadmapStore(); });
  };
  await answer('not_organized');
  expect(container.textContent).toContain(title);
  await answer('scheduled');
  expect(container.textContent).not.toContain('Add what happened after');
  // AC1j (xi): a newer test asks again, and a booking given for it counts.
  const month = container.querySelector<HTMLSelectElement>(`dialog select#${id}_last_date, dialog select#${id}-last-date`)!;
  fireEvent.change(month, { target: { value: '2025-03' } });
  await wait(1200);
  await act(async () => { await flushRoadmapStore(); });
  expect([month.value, status()!.value]).toEqual(['2025-03', '']);
  expect(container.textContent).toContain(title);
  await answer('scheduled');
  expect(status()!.value).toBe('scheduled');
  expect(container.textContent).not.toContain('Add what happened after');
});
