// @vitest-environment jsdom
/**
 * US-07 AC1l: "Not having it (agreed with my doctor)" on the web form. The whole widget renders over a real
 * RoadmapStore on jsdom's localStorage, so the form shows what the record says after each save.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { buildChatContextJson } from '@roadmap/health-core/chat-context';
import { countedScreenings } from '@roadmap/health-core/file-inputs';
import { readScreening } from '@roadmap/health-core/input-form';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { computePlan } from '@roadmap/health-core/plan';
import { recordScreeningTest } from '@roadmap/health-core/screening-history';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { REMOTE_CHANGED_EVENT, RoadmapStore } from '../storage/roadmap-store';
import { flushRoadmapStore, getShownErase, saveScreening } from '../lib/roadmap-data';
import { loadGuestInputs } from '../lib/storage';
import { seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
const chat = vi.hoisted(() => ({ context: (): unknown => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: ({ guestInputs }: { guestInputs: () => unknown }) => { chat.context = guestInputs; return null; } }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });

const AGREED = 'agreed_not_having';
// The iPhone's words (`RecordStore.recordChanged`), read from the app so the two stay the same.
const CHANGED = /static let recordChanged = "(.+)"/.exec(readFileSync('ios/HealthRoadmap/MyData/RecordStore.swift', 'utf8'))![1];
const SCREENINGS = {
  colorectal: { button: /colorectal/i, method: ['colorectal_method', 'fit_annual'], result: 'abnormal' },
  breast: { button: /breast/i, method: ['breast_frequency', 'annual'], result: 'abnormal' },
  cervical: { button: /cervical/i, method: ['cervical_method', 'hpv_every_5yr'], result: 'abnormal' },
  lung: { button: /lung/i, method: ['lung_screening', 'annual_ldct'], result: 'abnormal' },
  dexa: { button: /bone density/i, method: ['dexa_screening', 'dexa_scan'], result: 'osteoporosis' },
} as const;
type Id = keyof typeof SCREENINGS;

/** A woman, 66 unless told, with one abnormal test saved, its questions open. */
async function open(id: Id, extra: Array<[string, string]> = [], birthYear = 1960) {
  const { button, method, result } = SCREENINGS[id];
  await seedGuest({ sex: 'female', heightCm: 165, birthYear, birthMonth: 1 }, [['weight', 70]]);
  const smoked = id === 'lung' ? [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']] : [];
  for (const [key, value] of [...smoked, [...method], [`${id}_last_date`, '2025-01'], [`${id}_result`, result], ...extra]) await saveScreening(key, value, getShownErase());
  await flushRoadmapStore();
  const { container, findByRole } = render(<HealthTool />);
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  fireEvent.click(await findByRole('button', { name: (name) => button.test(name) && !/ is due( and \d+ more)?$/.test(name) }));
  const field = (key: string) => container.querySelector<HTMLSelectElement>(`select#${`${id}_${key}`}, select#${`${id}-${key}`.replace(/_/g, '-')}`);
  await waitFor(() => expect(field('followup_status')).not.toBeNull());
  const pick = (key: string, value: string) => fireEvent.change(field(key)!, { target: { value } });
  const said = vi.spyOn(window, 'alert').mockImplementation(() => {});
  return { container, field, pick, said, shown: () => field('followup_status')?.value };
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
    const { field, pick, said, shown } = await open(id, [[`${id}_followup_status`, 'scheduled'], [`${id}_followup_date`, '2027-03']]);
    await saveScreening(`${id}_last_date`, '2025-09', getShownErase()); // the record moves on, the page is not told
    pick('followup_status', AGREED);
    expect([field('last_date')!.value, shown()]).toEqual(['2025-09', 'scheduled']);
    expect(said.mock.calls).toEqual([[CHANGED]]);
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

describe('US-07 AC1j (viii), AC1o: a new test date on the web form, the page and the saved record give the same card', () => {
  type Card = { id: string; priority: string; title: string };
  const own = (id: Id, list: readonly Card[]) => list.filter((c) => c.id.startsWith(`screening-${id}`)).map((c) => `${c.priority}: ${c.title}`);
  const file = async () => (await new LocalStorageAdapter().read(ROADMAP_FILE_NAME)).body as RoadmapFile;
  /** The full plan's card from the page's own answers, as the chat is sent it, once the saved record gives the same one. */
  const card = async (id: Id, step = '') => {
    const page = () => own(id, JSON.parse(buildChatContextJson(chat.context())!).currentSuggestions);
    await act(async () => {});
    const atOnce = page();
    await record();
    const saved = own(id, computePlan(await file(), new Date()).results.suggestions);
    expect([atOnce, page()], step).toEqual([saved, saved]);
    return saved.join();
  };
  const DONE = (id: Id): Array<[string, string]> => [[`${id}_followup_status`, 'completed'], [`${id}_followup_date`, '2025-03']];
  const ORGANIZE = { breast: 'urgent: Organize diagnostic imaging/biopsy', cervical: 'urgent: Organize colposcopy', lung: 'urgent: Organize follow-up imaging' };

  it('cervical: a newer date typed is urgent on the page too, not "Discuss"', async () => {
    const { pick } = await open('cervical', DONE('cervical'));
    pick('last_date', '2025-06');
    expect(await card('cervical')).toBe(ORGANIZE.cervical);
  });

  it.each(['breast', 'cervical', 'lung'] as const)('%s: the date put back, on a page opened after the change: the follow-up month is back too', async (id) => {
    const { field, pick, shown } = await open(id, [...DONE(id), [`${id}_last_date`, '2025-06']]);
    expect([shown(), await card(id)]).toEqual(['', ORGANIZE[id]]);
    pick('last_date', '2025-01');
    expect(await card(id)).toMatch(/up to date|overdue/);
    expect([shown(), field('followup_date')!.value]).toEqual(['completed', '2025-03']);
  });

  it.each(Object.keys(SCREENINGS) as Id[])('%s: the same card after each step', async (id) => {
    const { container, field, pick } = await open(id, DONE(id));
    const [method, value] = SCREENINGS[id].method, box = () => container.querySelector<HTMLSelectElement>(`select#${method}, select#${method.replace(/_/g, '-')}`)!;
    for (const [key, to] of [['last_date', '2025-06'], ['last_date', '2025-01'], ['last_date', '2025-06'], ['followup_status', 'scheduled'], ['last_date', '2025-08'], ['followup_status', 'completed'],
      ['followup_date', '2025-09'], ['last_date', '2025-10'], ['last_date', '2025-08'], ['result', 'normal'], ['result', SCREENINGS[id].result], ['followup_status', 'completed'], ['method', 'not_yet_started'], ['method', value], ['last_date', '2025-09'], ['result', SCREENINGS[id].result]]) {
      if (key === 'method') fireEvent.change(box(), { target: { value: to } });
      else if (field(key)) pick(key, to);
      await card(id, `${key} ${to}`);
    }
  });

  it('cervical: a follow-up month picked while the new test date is still being saved stays on the page', async () => {
    const { field, pick } = await open('cervical', DONE('cervical'));
    pick('last_date', '2025-02');
    pick('followup_date', '2025-05');
    await act(async () => {});
    expect(field('followup_date')!.value).toBe('2025-05');
    expect((await record())('cervical_followup_date')).toBe('2025-05');
    expect(field('followup_date')!.value).toBe('2025-05');
  });

  it('cervical: a proven second test, then another method: urgent on the page too', async () => {
    const { container } = await open('cervical', DONE('cervical'));
    const adapter = new LocalStorageAdapter(), { body, version } = await adapter.read(ROADMAP_FILE_NAME);
    await adapter.write(ROADMAP_FILE_NAME, recordScreeningTest(body as RoadmapFile, { screening: 'cervical', method: 'hpv_every_5yr', date: '2025-06', result: 'abnormal' }, new Date().toISOString()), version);
    window.dispatchEvent(new Event('focus'));
    await wait(100);
    expect(await card('cervical')).toBe('attention: Discuss your new cervical result');
    fireEvent.change(container.querySelector('select#cervical-method')!, { target: { value: 'pap_every_3yr' } });
    expect(await card('cervical')).toBe(ORGANIZE.cervical);
  });
});

// The record moves on and the page is not told yet, as when a sync lands while the profile form holds the redraw.
const behind = async (rows: Array<[string, string]>) => { for (const [key, value] of rows) await saveScreening(key, value, getShownErase()); };
const offered = (box: HTMLSelectElement | null) => [...box!.options].some((o) => o.value === AGREED);

describe.each(Object.keys(SCREENINGS) as Id[])('US-07 AC1l: the follow-up moves on behind the web form, %s', (id) => {
  const STATUS = `${id}_followup_status`, DATE = `${id}_followup_date`;

  it.each([['2026-11'], ['']])('completed (month "%s"): the answer is not taken, the page shows the completed follow-up, and a new answer is', async (month) => {
    const { field, pick, said, shown } = await open(id, [[STATUS, 'scheduled'], [DATE, '2027-03']]);
    await behind([[STATUS, 'completed'], [DATE, month]]);
    pick('followup_status', AGREED);
    expect([shown(), field('followup_date')!.value, offered(field('followup_status'))]).toEqual(['completed', month, false]);
    expect(said.mock.calls).toEqual([[CHANGED]]);
    const saved = await record();
    expect([saved(STATUS), saved(DATE)]).toEqual(['completed', month]);
    pick('followup_status', 'not_organized');
    pick('followup_status', AGREED);
    const again = await record();
    expect([again(STATUS), again(DATE), shown()]).toEqual([AGREED, '', AGREED]);
    expect(said).toHaveBeenCalledTimes(1);
  });

  it.each([[''], ['not_organized'], ['scheduled']])('booked, or given a month, over "%s": the answer is taken and clears the month', async (before) => {
    const { pick, said, shown } = await open(id, before ? [[STATUS, before]] : []);
    await behind([[STATUS, 'scheduled'], [DATE, '2027-03']]);
    pick('followup_status', AGREED);
    const saved = await record();
    expect([shown(), saved(STATUS), saved(DATE), said.mock.calls]).toEqual([AGREED, AGREED, '', []]);
  });

  it('another result: the answer is not taken and the page shows the record', async () => {
    const { field, pick, said, shown } = await open(id);
    await behind([[`${id}_result`, '']]);
    pick('followup_status', AGREED);
    expect([field('result')!.value, field('followup_status'), said.mock.calls]).toEqual(['', null, [[CHANGED]]]);
    pick('result', SCREENINGS[id].result);
    pick('followup_status', AGREED);
    expect([(await record())(STATUS), shown()]).toEqual([AGREED, AGREED]);
    expect(said).toHaveBeenCalledTimes(1);
  });

  it('completed news that lands in the same moment as the pick', async () => {
    const { field, pick, said, shown } = await open(id);
    await behind([[STATUS, 'completed'], [DATE, '2026-11']]);
    act(() => { window.dispatchEvent(new CustomEvent(REMOTE_CHANGED_EVENT)); pick('followup_status', AGREED); });
    const saved = await record();
    expect([shown(), offered(field('followup_status')), saved(STATUS), saved(DATE)]).toEqual(['completed', false, 'completed', '2026-11']);
    expect(said.mock.calls).toEqual([[CHANGED]]);
  });

  it('the other order: the answer is saved, then another tab completes the follow-up', async () => {
    const { field, pick, said, shown } = await open(id, [[STATUS, 'scheduled'], [DATE, '2027-03']]);
    pick('followup_status', AGREED);
    await record();
    const tab = await RoadmapStore.create(new LocalStorageAdapter());
    tab.saveScreening(STATUS, 'completed', tab.shownErase);
    tab.saveScreening(DATE, '2026-11', tab.shownErase);
    await tab.flush();
    window.dispatchEvent(new Event('focus'));
    const saved = await record();
    expect([shown(), field('followup_date')?.value, offered(field('followup_status')), saved(STATUS), saved(DATE), said.mock.calls]).toEqual(['completed', '2026-11', false, 'completed', '2026-11', []]);
  });
});

it('US-07 AC1l: an erase behind the page: nothing of the answer is left in the record', async () => {
  const { field, pick, said } = await open('colorectal');
  const tab = await RoadmapStore.create(new LocalStorageAdapter());
  await tab.deleteAllData({});
  await flushRoadmapStore();
  pick('followup_status', AGREED);
  const saved = await record();
  expect([saved('colorectal_followup_status'), field('followup_status'), said.mock.calls]).toEqual(['', null, []]);
});

// Brad 2026-12-24, passed on by his agent: "My health shows the filled-in answer only, no new card there."
it.each([
  ['colorectal', 1960], ['colorectal', 1948], ['cervical', 1948], ['lung', 1940], ['dexa', 1960], ['dexa', 1938],
] as const)('US-07 AC1l: My health, %s, born %i: one row in the Screening section, the filled-in answer, and no card for it', async (id, born) => {
  const { container, pick, shown } = await open(id, [['lung_smoking_history', 'former_smoker'], ['lung_pack_years', '30']], born);
  const rows = [...container.querySelectorAll('.mh-topic[data-topic="screening"] .mh-record-row')].filter((row) => SCREENINGS[id].button.test(row.textContent!));
  expect(rows.map((row) => row.closest('.section-card')?.nextElementSibling?.textContent)).toEqual([expect.stringMatching(id === 'dexa' ? /^DEXA scans/ : /^Schedules follow/)]);
  const cards = () => [...container.querySelectorAll('.suggestion-title-text')].map((el) => el.textContent);
  const asks = (title: string | null) => title!.startsWith('Add what happened after your ');
  const before = cards();
  expect(before.filter(asks)).toHaveLength(1); // AC1p's card, until the answer
  expect(before.length).toBeGreaterThan(1);
  pick('followup_status', AGREED);
  await record();
  expect(shown()).toBe(AGREED);
  expect(cards()).toEqual(before.filter((title) => !asks(title)));
});
