// @vitest-environment jsdom
/**
 * US-07 AC1l: "Not having it (agreed with my doctor)" on the web form. The whole widget renders over a real
 * RoadmapStore on jsdom's localStorage, so the form shows what the record says after each save.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { countedScreenings } from '@roadmap/health-core/file-inputs';
import { readScreening } from '@roadmap/health-core/input-form';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { flushRoadmapStore, getShownErase, saveScreening } from '../lib/roadmap-data';
import { loadGuestInputs } from '../lib/storage';
import { seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });

const AGREED = 'agreed_not_having';
const SCREENINGS = {
  colorectal: { button: /colorectal/i, method: ['colorectal_method', 'fit_annual'], result: 'abnormal' },
  cervical: { button: /cervical/i, method: ['cervical_method', 'hpv_every_5yr'], result: 'abnormal' },
  lung: { button: /lung/i, method: ['lung_screening', 'annual_ldct'], result: 'abnormal' },
  dexa: { button: /bone density/i, method: ['dexa_screening', 'dexa_scan'], result: 'osteoporosis' },
} as const;
type Id = keyof typeof SCREENINGS;

/** A woman, 66 unless told, with one abnormal test saved, its questions open. */
async function open(id: Id, extra: Array<[string, string]> = [], birthYear = 1960) {
  const { button, method, result } = SCREENINGS[id];
  await seedGuest({ sex: 'female', heightCm: 165, birthYear, birthMonth: 1 }, [['weight', 70]]);
  for (const [key, value] of [[...method], [`${id}_last_date`, '2025-01'], [`${id}_result`, result], ...extra]) await saveScreening(key, value, getShownErase());
  await flushRoadmapStore();
  const { container, findByRole } = render(<HealthTool />);
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  fireEvent.click(await findByRole('button', { name: button }));
  const field = (key: string) => container.querySelector<HTMLSelectElement>(`select#${`${id}_${key}`}, select#${`${id}-${key}`.replace(/_/g, '-')}`);
  await waitFor(() => expect(field('followup_status')).not.toBeNull());
  const pick = (key: string, value: string) => fireEvent.change(field(key)!, { target: { value } });
  return { container, field, pick, shown: () => field('followup_status')?.value };
}
async function record() {
  await wait(1200);
  await act(async () => { await flushRoadmapStore(); });
  const { screenings } = (await new LocalStorageAdapter().read(ROADMAP_FILE_NAME)).body as RoadmapFile;
  return (key: string) => readScreening(countedScreenings(screenings), key);
}

describe.each(['colorectal', 'dexa'] as const)('US-07 AC1l: the web form, %s', (id) => {
  it('the answer stays after the save and clears the follow-up date', async () => {
    const { pick, shown } = await open(id, [[`${id}_followup_status`, 'scheduled'], [`${id}_followup_date`, '2027-03']]);
    pick('followup_status', AGREED);
    const saved = await record();
    expect([shown(), saved(`${id}_followup_status`), saved(`${id}_followup_date`)]).toEqual([AGREED, AGREED, '']);
  });

  it('a new last date clears it, on the page and in what the chat is sent', async () => {
    const { pick, shown } = await open(id);
    pick('followup_status', AGREED);
    await record();
    expect(JSON.stringify(loadGuestInputs())).toContain(AGREED);
    pick('last_date', '2025-06');
    await act(async () => {}); // saved at once: no waiting change shows a stale answer
    expect(shown()).toBe('');
    expect((await record())(`${id}_followup_status`)).toBe('');
    expect(JSON.stringify(loadGuestInputs())).not.toContain(AGREED);
    pick('followup_status', AGREED);
    expect([(await record())(`${id}_followup_status`), shown()]).toEqual([AGREED, AGREED]);
  });

  it('a date, result or method still waiting to save is written first, so the answer given after it counts', async () => {
    const { container, pick, shown } = await open(id);
    pick('last_date', '2025-06');
    pick('followup_status', AGREED);
    const saved = await record();
    expect([saved(`${id}_last_date`), saved(`${id}_followup_status`), shown()]).toEqual(['2025-06', AGREED, AGREED]);
    pick('result', '');
    pick('result', SCREENINGS[id].result);
    pick('followup_status', AGREED);
    expect([(await record())(`${id}_followup_status`), shown()]).toEqual([AGREED, AGREED]);
    const [method, value] = SCREENINGS[id].method;
    const box = container.querySelector<HTMLSelectElement>(`select#${method}, select#${method.replace(/_/g, '-')}`)!;
    fireEvent.change(box, { target: { value: id === 'colorectal' ? 'other' : value } });
    pick('followup_status', AGREED);
    expect([(await record())(`${id}_followup_status`), shown()], 'after the method').toEqual([AGREED, AGREED]);
  });

  it('an answer picked while the save around the old one lands is not overwritten', async () => {
    const { pick, shown } = await open(id, [[`${id}_followup_status`, AGREED]]);
    expect(shown()).toBe(AGREED);
    pick('last_date', '2025-06');
    pick('followup_status', 'scheduled');
    await act(async () => {});
    expect(shown()).toBe('scheduled');
    expect((await record())(`${id}_followup_status`)).toBe('scheduled');
  });

  it('a test the page does not show yet is shown, and the question stays open', async () => {
    const { field, pick, shown } = await open(id, [[`${id}_followup_status`, 'scheduled'], [`${id}_followup_date`, '2027-03']]);
    await saveScreening(`${id}_last_date`, '2025-09', getShownErase()); // the record moves on, the page is not told
    pick('followup_status', AGREED);
    expect([field('last_date')!.value, shown()]).toEqual(['2025-09', 'scheduled']);
    const saved = await record();
    expect([saved(`${id}_followup_status`), saved(`${id}_followup_date`)]).toEqual(['scheduled', '2027-03']);
    pick('followup_status', AGREED);
    expect((await record())(`${id}_followup_status`)).toBe(AGREED);
  });
});

it.each(['completed', 'scheduled'])('US-07 AC1j (viii): the web form, lung, "%s" with no month: a new test date opens the question again on the page, the same month does not', async (status) => {
  const { field, pick, shown } = await open('lung', [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30'], ['lung_followup_status', status]]);
  expect(shown()).toBe(status);
  pick('last_date', '2025-06');
  await act(async () => {});
  expect([field('last_date')!.value, field('result')!.value, shown()]).toEqual(['2025-06', 'abnormal', '']);
  expect((await record())('lung_followup_status')).toBe('');
  pick('followup_status', status);
  expect([(await record())('lung_followup_status'), shown()]).toEqual([status, status]);
  await saveScreening('lung_last_date', '2025-06', getShownErase());
  expect((await record())('lung_followup_status')).toBe(status);
});

// Brad 2026-12-24, passed on by his agent: "My health shows the filled-in answer only, no new card there."
it.each([
  ['colorectal', 1960], ['colorectal', 1948], ['cervical', 1948], ['lung', 1940], ['dexa', 1960], ['dexa', 1938],
] as const)('US-07 AC1l: My health, %s, born %i: one row in the Screening section, the filled-in answer, and no card for it', async (id, born) => {
  const { container, pick, shown } = await open(id, [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']], born);
  const rows = [...container.querySelectorAll('.mh-topic[data-topic="screening"] .mh-record-row')].filter((row) => SCREENINGS[id].button.test(row.textContent!));
  expect(rows.map((row) => row.closest('.section-card')?.nextElementSibling?.textContent)).toEqual([expect.stringMatching(id === 'dexa' ? /^DEXA scans/ : /^Schedules follow/)]);
  const cards = () => [...container.querySelectorAll('.suggestion-title-text')].map((el) => el.textContent);
  const before = cards();
  expect(before.length).toBeGreaterThan(0);
  pick('followup_status', AGREED);
  await record();
  expect(shown()).toBe(AGREED);
  expect(cards()).toEqual(before);
});
