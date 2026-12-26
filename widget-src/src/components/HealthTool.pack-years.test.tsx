// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { getShownErase, saveChangedMeasurements, saveScreening } from '../lib/roadmap-data';
import { DRAFTS_CLEARED_EVENT } from '../lib/storage';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { REMOTE_CHANGED_EVENT, RoadmapStore } from '../storage/roadmap-store';
import { recordOnDisk, seedGuest, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { openRecordSheet, recordButton } from '../testing/record-sheet';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({
  ...(await original<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
useHealthToolLifecycle({ fakeTimers: true });

const REFUSED = 'That is not an answer this question offers.';
const saved = async () => (await recordOnDisk()).screenings.lungPackYears ?? null;

async function open(held?: string) {
  await seedGuest({ sex: 'male', birthYear: 1961, birthMonth: 1, heightCm: 178, unitSystem: 'si' });
  await saveScreening('lung_smoking_history', 'former_smoker', getShownErase());
  if (held) await saveScreening('lung_pack_years', held, getShownErase());
  const view = render(<HealthTool />);
  await waitFor(() => expect(recordButton(view, /lung/i)).toBeTruthy());
  openRecordSheet(view, /lung/i);
  const box = () => view.container.querySelector<HTMLInputElement>('#lung-pack-years')!;
  const words = () => view.container.querySelector('#lung-pack-years-error')?.textContent ?? null;
  act(() => box().focus());
  return { view, box, words, dialog: () => view.container.querySelector('dialog')! };
}

/** One key at a time; a key the page stops types nothing. */
async function type(box: () => HTMLInputElement, text: string, key: (ch: string) => string, after?: () => Promise<void>) {
  let shown = '';
  for (const ch of text) {
    if (!fireEvent.keyDown(box(), { key: key(ch) })) continue;
    shown += ch;
    fireEvent.input(box(), { inputType: 'insertText', data: ch, target: { value: shown } });
    await wait(400);
    await after?.();
  }
}

const ANSWERS: Array<[typed: string, answer: number | null]> = [
  ['7.5', 7.5], ['7,5', 7.5], ['12.5', 12.5], ['0.5', 0.5], ['.5', 0.5], ['7.', 7], ['20.5', 20.5], ['19.9', 19.9], ['20', 20], ['200', 200],
  ['200.5', null], ['7.55', null], ['1,234', null], ['1/2', null], ['7a5', null], ['-5', null],
];

it.each(ANSWERS)('US-25 AC8 typed %s: no key saves, and leaving the box saves %s or keeps the last answer', async (typed, answer) => {
  const { view, box, words, dialog } = await open('30');
  await type(box, typed, ch => ch, async () => expect(await saved()).toBe(30));
  expect([box().value, words(), box().getAttribute('aria-invalid')]).toEqual([typed, answer === null ? REFUSED : null, answer === null ? 'true' : null]);
  act(() => box().blur());
  await wait(400);
  expect(await saved()).toBe(answer ?? 30);
  expect([box().value, words()]).toEqual(answer === null ? [typed, REFUSED] : [String(answer), null]);
  const start = dialog().querySelector('.suggestion-card')?.textContent ?? '';
  expect(start.includes(`With ${answer ?? 30} pack-years of smoking history`)).toBe((answer ?? 30) >= 20);
  expect(view.container.querySelector('#lung-screening') !== null).toBe((answer ?? 30) >= 20);
});

it.each(ANSWERS)('US-25 AC8 pasted, and typed with keys that have no name: %s', async (text, answer) => {
  const { box, words } = await open();
  fireEvent.input(box(), { inputType: 'insertFromPaste', data: text, target: { value: text } });
  act(() => box().blur());
  await wait(400);
  expect([await saved(), words()]).toEqual([answer, answer === null ? REFUSED : null]);
  act(() => box().focus());
  await type(box, text, () => 'Unidentified');
  act(() => box().blur());
  await wait(400);
  expect([await saved(), words()]).toEqual([answer, answer === null ? REFUSED : null]);
});

it('US-25 AC8 an emptied box clears the answer on leaving, and a box left alone keeps 22.5', async () => {
  const { box } = await open('22.5');
  expect(box().value).toBe('22.5');
  act(() => box().blur());
  await wait(400);
  expect(await saved()).toBe(22.5);
  act(() => box().focus());
  fireEvent.input(box(), { inputType: 'deleteContentBackward', target: { value: '' } });
  await wait(400);
  expect(await saved()).toBe(22.5);
  act(() => box().blur());
  await wait(400);
  expect(await saved()).toBeNull();
});

type Page = Awaited<ReturnType<typeof open>>;
const signal = (name: string) => act(() => { window.dispatchEvent(new Event(name)); });
/** Every way out: the box keeps the focus until the page itself takes it. */
const LEAVE: Record<string, (page: Page) => unknown> = {
  'moving on': ({ box }) => act(() => box().blur()),
  Enter: ({ box }) => fireEvent.keyDown(box(), { key: 'Enter' }),
  Done: ({ view, box }) => {
    // The press leaves the focus and the sheet's height as they are, so the click still lands on Done.
    expect(fireEvent.mouseDown(view.getByText('Done'))).toBe(false);
    expect(document.activeElement).toBe(box());
    fireEvent.click(view.getByText('Done'));
  },
  'Escape or the phone\'s back gesture': ({ dialog }) => fireEvent(dialog(), new Event('cancel', { cancelable: true })),
  'a close by the browser itself': ({ dialog }) => { dialog().removeAttribute('open'); fireEvent(dialog(), new Event('close')); },
  'browser Back': () => act(() => history.back()),
  'another sheet opening': ({ view }) => fireEvent.click(recordButton(view, /colorectal/i)!),
  'a guide link': ({ dialog }) => { const link = dialog().querySelector<HTMLElement>('.hr-guide')!; act(() => link.focus()); fireEvent.click(link); },
  'closing the tab': () => signal('pagehide'),
  'a log-off clearing the screen': () => signal(DRAFTS_CLEARED_EVENT),
  'a change from another device that takes the question away': async () => {
    await act(async () => { await saveChangedMeasurements({ birthYear: 2000 }, { birthYear: 1961 }, getShownErase()); });
    signal(REMOTE_CHANGED_EVENT);
  },
};
const OPEN = ['moving on', 'Enter', 'a guide link', 'closing the tab', 'another sheet opening'];
it.each(Object.keys(LEAVE))('US-25 AC8a %s keeps a finished number, drops a refused one and leaves an untouched box alone', async way => {
  for (const [typed, answer] of [['45.5', 45.5], ['7.55', 30], ['', 30]] as const) {
    localStorage.clear();
    history.replaceState(null, '');
    const page = await open('30');
    await type(page.box, typed, ch => ch);
    const stamp = async () => (await recordOnDisk()).screenings;
    const before = await stamp();
    await LEAVE[way](page);
    if (!OPEN.includes(way)) await waitFor(() => expect(page.view.container.querySelector('#lung-pack-years')).toBeNull());
    await wait(400);
    expect([typed, await saved()]).toEqual([typed, answer]);
    if (answer === 30) expect(await stamp()).toEqual(before);
    page.view.unmount();
  }
});

it.each([[false], [true]])('US-25 AC8a an erase drops the number still in the box (record started again, and all drawn in one step: %s)', async again => {
  const alert = vi.fn();
  vi.stubGlobal('alert', alert);
  const { view, box } = await open('30');
  await type(box, '45.5', ch => ch);
  const other = await RoadmapStore.create(new LocalStorageAdapter()); // another tab of this browser
  await act(async () => {
    await other.deleteAllData();
    if (again) {
      other.saveChangedMeasurements({ sex: 'male', birthYear: 1961, birthMonth: 1, heightCm: 178 }, {}, other.eraseIdentity);
      other.saveScreening('lung_smoking_history', 'former_smoker', other.eraseIdentity);
    }
    await other.flush();
    await vi.advanceTimersByTimeAsync(6000); // re-reads are at most one in five seconds
    window.dispatchEvent(new Event('focus'));
    if (again) await vi.advanceTimersByTimeAsync(1000); // React draws as act ends: the sheet goes and the new erase shows at once
  });
  await waitFor(() => expect(view.container.querySelector('dialog')).toBeNull());
  await wait(1500);
  expect([await saved(), alert.mock.calls]).toEqual([null, []]);
});

it('US-25 AC8 hiding the page keeps a number half typed on screen and out of the record', async () => {
  const { box } = await open();
  await type(box, '7', ch => ch);
  const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  hidden.mockRestore();
  await wait(400);
  expect([box().value, await saved()]).toEqual(['7', null]);
});
