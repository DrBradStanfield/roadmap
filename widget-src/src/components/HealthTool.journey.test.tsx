// @vitest-environment jsdom
/**
 * The feedback of 2026-09-22, replayed as the guest lived it (US-03, US-04,
 * US-21, US-34). "After putting some bloodtests in on the wrong day it became
 * impossible to remove or change the date they are for. It also is impossible
 * to edit a mistyped 'add a blood test' or to at least delete it and enter a
 * new one. When trying to edit things I repeatedly accidentally added new
 * things that also became impossible to edit or remove."
 *
 * The record is append-only: nothing here removes a value. A value reaches it
 * only when the user commits one. A whole blood test can move to another day
 * (US-04 AC5).
 *
 * The whole widget renders over a REAL RoadmapStore on this browser's
 * localStorage, the guest's own backend. Only the network edges and the chat's
 * own UI are stubbed, and one test holds a correction in flight. Every
 * assertion reads the record file itself, through the adapter that stores it,
 * or what the page shows.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ChatEditTarget } from '../hooks/useChatState';
import { render, cleanup, fireEvent, waitFor, within, act, type RenderResult } from '@testing-library/react';
import { toCanonicalValue } from '@roadmap/health-core/units';
import { formatDisplayValue } from '@roadmap/health-core/units-display';
import { localDay } from '@roadmap/health-core/merge';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import type { FileLabValue, FileMeasurement, RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { ProposedEdit } from '@roadmap/health-core/chat-edits';
import { REMOTE_CHANGED_EVENT, RoadmapStore, type CorrectStatus } from '../storage/roadmap-store';
import { BACKEND_KEY } from '../storage/web-record-host';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import {
  addMeasurement,
  correctValue,
  flushRoadmapStore,
  initRoadmapStore,
  loadAllHistory,
  saveChangedMeasurements,
  setPreEraseHook, getShownErase,
} from '../lib/roadmap-data';
import { BT_TIMELINE_DRAFT_KEY, VITALS_DRAFT_KEY } from '../lib/storage';
import { trackProductEvent } from '../lib/server-api';
import { addPressure, openAboutYou, placeHalfAlone, showTables, trackLiveRefresh, stopLiveRefresh, recordOnDisk } from '../testing/health-tool-harness';
import { hidePage, pickDraftDate, press, pressMouse, pressWithoutFocus, releaseMouse, showPage, typeInto, typeWithoutTap } from '../testing/matrix-gestures';
import { SAME_SLOT, SAVE_ERRORS } from './BloodTestTimeline';

// What the chat is told: the context the page hands the chat column. And how
// the chat proposes an edit to the form.
const chat = vi.hoisted(() => ({
  context: null as Record<string, unknown> | null,
  proposeEdit: null as null | ((edits: ProposedEdit[]) => void),
}));
// What the page does as a lab upload starts, before any file is read, and
// once its values are saved.
const upload = vi.hoisted(() => ({
  onStart: null as null | (() => Promise<void>),
  onComplete: null as null | (() => Promise<void>),
}));

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ guestInputs, onProposeEdit }: { guestInputs: () => Record<string, unknown> | null; onProposeEdit: ChatEditTarget }) => {
    chat.context = guestInputs(); // what a message sent now would carry
    chat.proposeEdit = (edits) => onProposeEdit.take(edits, onProposeEdit.ask(), true); // asked and answered at once
    return null;
  },
}));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
// Once the onboarding is done the plan's tiles sit on their rows' pages (US-62 AC26):
// the tiles the plan hands My health are what it read.
const planSeen = vi.hoisted(() => ({ tiles: [] as Array<{ label: string; value: string; unit: string; key: string }> }));
vi.mock('../hooks/usePlanRows', async (importOriginal) => {
  const real = await importOriginal<typeof import('../hooks/usePlanRows')>();
  return { ...real, usePlanRows: (options: Parameters<typeof real.usePlanRows>[0]) => {
    const rows = real.usePlanRows(options);
    planSeen.tiles = rows.tiles;
    return rows;
  } };
});
vi.mock('./UploadModal', () => ({
  UploadModal: ({ onStart, onComplete }: { onStart: () => Promise<void>; onComplete: () => Promise<void> }) => {
    upload.onStart = onStart;
    upload.onComplete = onComplete;
    return null;
  },
}));

import { HealthTool } from './HealthTool';
import { eraseDone } from '../lib/erase-copy';
import { deleteButton, openSettings } from '../testing/settings';
import { seedOpenLabValues } from '../testing/seed-record';
import { loadUploadWindow } from '../testing/upload-window';

// Read at assertion time, not module load: a run that crosses local midnight stamps rows with the new day.
const localToday = () => localDay(new Date());
const RIGHT_DAY = '2026-08-15';

/** The guest's record as this browser holds it, after every pending save. */
// A blood test is a core lab row (US-66), read here as the measurement it was.
const rowsOf = async (metric: string) => toOldShape(await recordOnDisk()).measurements.filter((m) => m.metricType === metric);
const active = <T extends { status: string }>(rows: T[]) => rows.filter((r) => r.status === 'active');
const day = (r: FileMeasurement | FileLabValue) => r.recordedAt.slice(0, 10);
const activeOn = async (metric: string) => active(await rowsOf(metric)).map((m) => [m.value, day(m)]).sort();

/** A guest who has entered height, sex and birth date (and, to finish the
 *  onboarding, a weight: US-62 AC13). */
async function guest({ weight, born = true }: { weight?: number; born?: boolean } = {}) {
  await initRoadmapStore(new LocalStorageAdapter());
  await saveChangedMeasurements({ sex: 'male', heightCm: 178, ...(born && { birthYear: 1980, birthMonth: 1 }) }, {}, getShownErase());
  if (weight) await addMeasurement('weight', weight, '2026-09-01', getShownErase());
}

/** The same guest on a second visit, when the vitals show as a matrix. */
async function returningGuest(): Promise<RenderResult> {
  await guest({ weight: 82 });
  return secondVisit();
}
async function secondVisit(): Promise<RenderResult> {
  const first = render(<HealthTool />);
  await waitFor(() => expect(first.container.querySelector('.bt-timeline-title')).toBeTruthy());
  first.unmount();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.bt-vitals-card')).toBeTruthy());
  return view;
}

/** Wide desktop: plan, form and the chat column all on screen. */
function wideDesktop() {
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {},
  }));
}

/** Time passes, and the promises it settles run. */
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** The store heard another writer (a device, a connector): the page re-reads. */
const remoteChange = () => act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
/** A lab upload starts: both matrices commit their drafts, then the fields save. */
const uploadStarts = () => act(async () => { await upload.onStart!(); });
/** A lab upload has saved its values: the page re-reads. */
const uploadEnds = () => act(async () => { await upload.onComplete!(); });

/** Type into the onboarding's weight box and leave it. Its save runs 500 ms
 *  later; `beforeSave` acts while it waits. */
async function typeAndLeave(field: HTMLInputElement, value: string, beforeSave?: () => void) {
  typeInto(field, value);
  act(() => field.blur());
  beforeSave?.();
  await wait(600);
}
/** A guest who has typed today's weight into the onboarding's weight box. With the
 *  birth date on record that weight finishes the onboarding, and leaving it
 *  moves About you low, the weight joining the vitals (US-62 AC12); with none,
 *  the weight box stays beside the height. */
async function firstWeight(value: string, { born = true } = {}): Promise<RenderResult> {
  await guest({ born });
  const view = render(<HealthTool />);
  await typeAndLeave(await shown<HTMLInputElement>(view.container, '#weightKg'), value);
  await waitFor(async () => expect(await activeOn('weight')).toEqual([[Number(value), localToday()]]));
  return view;
}
/** The onboarding's weight box, beside the height, which holds today's
 *  saved weight (US-62 AC13). */
const openToday = (view: RenderResult) => shown<HTMLInputElement>(view.container, '#weightKg');
/** The line a typed weight shows under the box: what saving it replaces. */
const weightReference = (view: RenderResult) =>
  view.container.querySelector('label[for="weightKg"]')!.closest('.health-field')!.querySelector('.previous-reference')?.textContent ?? null;
/** The store's next correction waits for the call this hands back: a save
 *  caught in flight, so the user can type while it runs. */
function holdNextCorrection(): () => void {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const correct = RoadmapStore.prototype.correctValue;
  vi.spyOn(RoadmapStore.prototype, 'correctValue').mockImplementationOnce(function (this: RoadmapStore, ...args) {
    return held.then(() => correct.apply(this, args)) as unknown as CorrectStatus;
  });
  return release;
}

function bloodMatrix(container: HTMLElement): HTMLElement {
  return container.querySelector('.bt-timeline-title')!.closest('.bt-timeline') as HTMLElement;
}
const vitalsMatrix = (container: HTMLElement) => container.querySelector('.bt-vitals-card') as HTMLElement;
function row(scope: Element, label: string): HTMLElement {
  const rows = Array.from(scope.querySelectorAll<HTMLElement>('.bt-row'));
  const found = rows.find((r) => r.querySelector('.bt-name-label')?.textContent === label);
  if (!found) throw new Error(`no row ${label}`);
  return found;
}
const draftInput = (scope: Element, label: string) => row(scope, label).querySelector('.bt-cell-draft input') as HTMLInputElement;
/** A saved column's empty cell for that test; the table shown first, as a person must (US-62 AC57). */
const backfillInput = (scope: Element, label: string) => { showTables(); return row(scope, label).querySelector('.bt-cell-backfill input') as HTMLInputElement; };
/** One half of the blood pressure in the vitals matrix's New column. */
const bpHalf = (scope: Element, half: 'Systolic' | 'Diastolic') =>
  row(scope, 'Blood pressure').querySelector(`.bt-cell-draft input[aria-label="${half} blood pressure"]`) as HTMLInputElement;
/** The element, once the page has rendered it. */
function shown<T extends HTMLElement>(container: HTMLElement, selector: string): Promise<T> {
  return waitFor(() => {
    const el = container.querySelector<T>(selector);
    if (!el) throw new Error(`${selector} is not on the page`);
    return el;
  });
}
/** Click a saved value open, as a person does, and hand back its editor input; the table shown first (US-62 AC57). */
function openEditor(cellRow: HTMLElement, which: 'first' | 'last' = 'first'): HTMLInputElement {
  showTables();
  const cells = cellRow.querySelectorAll('.bt-cell-clickable');
  fireEvent.click(cells[which === 'first' ? 0 : cells.length - 1]);
  return cellRow.querySelector('.bt-cell-correcting input') as HTMLInputElement;
}
/** A tap on text outside every matrix: nothing there takes the focus. */
function tapOutside(container: HTMLElement) {
  const text = container.querySelector('.alr-title') as HTMLElement;
  fireEvent.pointerDown(text);
  fireEvent.pointerUp(text);
}
/** Save as PDF, pressed as a person presses it. */
function savePdf(view: RenderResult) {
  const pdf = view.getAllByRole('button', { name: /Save as PDF/i })[0];
  press(pdf);
  fireEvent.click(pdf);
}
/** The LDL figure on the plan: its tile on the page, else the tile the plan holds. */
const ldlTile = (container: HTMLElement) => Array.from(container.querySelectorAll('.stat-card'))
  .find((c) => c.querySelector('.stat-label')?.textContent === 'LDL cholesterol')?.querySelector('.stat-value')?.textContent
  ?? planLdl();
const planLdl = () => {
  const tile = planSeen.tiles.find((t) => t.label === 'LDL cholesterol');
  return tile && `${tile.value} ${tile.unit}`;
};
/** The LDL the chat is told about: its current value and its newest dated point. */
function ldlInChat() {
  const history = (chat.context?.measurementHistory as Record<string, Array<{ value: number }>> | undefined)?.ldl ?? [];
  return [chat.context?.ldlC, history[history.length - 1]?.value];
}
/** A guest at stage 3 with one LDL in the record, and the page showing it. */
async function ldlOnRecord(value: number, day: string): Promise<RenderResult> {
  await guest({ weight: 82 });
  await addMeasurement('ldl', value, day, getShownErase());
  const view = render(<HealthTool />);
  await waitFor(() => expect(ldlTile(view.container)).toBe(`${value.toFixed(1)} mmol/L`));
  return view;
}
/** A press on a row's unit chip, which switches that test's unit. */
function toggleChip(scope: Element, label: string) {
  const chip = row(scope, label).querySelector('button.bt-unit-chip') as HTMLElement;
  press(chip);
  fireEvent.click(chip);
}
/** The user part-way through a profile edit. The page holds back a re-read
 *  until the edit is saved (US-34 AC4), so it shows an older record than the
 *  store holds. (178.5, not a whole number: a plausible height moves the
 *  focus on to the weight, which would leave the matrix.) */
const editHeight = (container: HTMLElement) => {
  openAboutYou(container); // a complete record's About you is rows (US-62 AC12)
  fireEvent.change(container.querySelector('#heightCm') as HTMLInputElement, { target: { value: '178.5' } });
};
/** A press on the blood-test title: out of the vitals matrix, into the page. */
const leaveVitals = (container: HTMLElement) => press(container.querySelector('.bt-timeline-title') as HTMLElement);
const DAY_MS = 24 * 60 * 60 * 1000;
/** A phone turned across 768 px, which swaps the whole form for another
 *  (useIsMobile). Each call turns it and waits while the form is built again. */
function rotatablePhone() {
  const heard = new Set<{ query: string; listener: (e: { matches: boolean }) => void }>();
  let portrait = false;
  const matches = (query: string) => (query.includes('max-width') ? portrait : !portrait);
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() { return matches(query); },
    media: query,
    addEventListener: (_: string, listener: (e: { matches: boolean }) => void) => heard.add({ query, listener }),
    removeEventListener: (_: string, listener: (e: { matches: boolean }) => void) => {
      for (const h of heard) if (h.listener === listener) heard.delete(h);
    },
  }));
  return async () => {
    act(() => {
      portrait = !portrait;
      for (const h of [...heard]) h.listener({ matches: matches(h.query) });
    });
    await wait(200);
  };
}
async function printedReading(view: RenderResult, label: string) {
  let printed = '';
  vi.stubGlobal('open', () => ({ document: { write: (html: string) => { printed = html; }, close() {} }, print() {} }));
  savePdf(view);
  await waitFor(() => expect(printed).not.toBe(''));
  return [...new DOMParser().parseFromString(printed, 'text/html').querySelectorAll('tbody tr')]
    .find(row => row.querySelector('th')?.textContent === label)?.querySelector('td')?.textContent;
}

it('prints auto-detected conventional weight with no saved unit system', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-PR');
  const view = await returningGuest();
  expect((await recordOnDisk()).profile.unitSystem).toBeUndefined();
  expect(await printedReading(view, 'Weight')).toBe('181 lbs');
});

beforeEach(() => {
  trackLiveRefresh();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  sessionStorage.clear();
  wideDesktop();
  Element.prototype.scrollIntoView ??= () => {}; // jsdom has no layout to scroll
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('open', () => null); // Save as PDF's print window
  vi.mocked(trackProductEvent).mockClear();
  chat.context = null;
  chat.proposeEdit = null;
  upload.onStart = null;
  upload.onComplete = null;
});
afterEach(async () => {
  stopLiveRefresh();
  cleanup();
  showPage();
  await flushRoadmapStore();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// US-02 AC4 / US-03 AC5: prove refusal at the real local record boundary.
// The upload window is a lazy chunk (US-12 AC34): mounted from the first render, as these tests expect.
beforeEach(async () => { await loadUploadWindow(); });

describe('malformed numeric drafts over the real record', () => {
  it.each([
    ['HbA1c', 'hba1c', '-5', '5,2 %', 5.2],
    ['HbA1c', 'hba1c', '1e1', '5,2 %', 5.2],
    ['Creatinine', 'creatinine', '1\t2', '1,2 mg/dL', 1.2],
  ] as const)('never persists %s text %j as another measurement', async (label, metric, text, safe, expected) => {
    await guest({ weight: 82 });
    let view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    toggleChip(bloodMatrix(view.container), label); // SI -> conventional, as in the report
    typeInto(draftInput(bloodMatrix(view.container), label), text);
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    fireEvent.keyDown(draftInput(bloodMatrix(view.container), label), { key: 'Enter' });
    await wait(600);
    expect(await rowsOf(metric)).toEqual([]);
    expect(await activeOn('ldl')).toEqual([[3.2, localToday()]]);
    view.unmount();
    view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const input = draftInput(bloodMatrix(view.container), label);
    expect(input.value).toBe(text);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(await rowsOf(metric)).toEqual([]);
    typeInto(input, safe);
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(async () => expect(await activeOn(metric)).toEqual([[toCanonicalValue(metric, expected, 'conventional'), localToday()]]));
  });
});

describe('the 2026-09-22 feedback: blood tests on the wrong day', () => {
  it('US-03 AC5: a value typed before its date is picked lands on the picked date', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const matrix = bloodMatrix(view.container);

    // The natural order: type the value, then go to fix the date.
    typeInto(draftInput(matrix, 'LDL cholesterol'), '3.2');
    const dateCell = matrix.querySelector('.bt-header-row .bt-cell-draft-date') as HTMLElement;
    fireEvent.pointerDown(dateCell);
    fireEvent.click(dateCell);
    const dateInput = dateCell.querySelector('input[type="date"]') as HTMLInputElement;
    act(() => dateInput.focus());
    await wait(60_000); // a person choosing a date
    fireEvent.change(dateInput, { target: { value: RIGHT_DAY } });
    act(() => dateInput.blur()); // the picker put away
    expect(await rowsOf('ldl')).toEqual([]);

    press(view.container.querySelector('.alr-add-btn') as HTMLElement); // on to the next thing
    await waitFor(async () => expect(active(await rowsOf('ldl')).map(day)).toEqual([RIGHT_DAY]));
  });

  it('US-04: a correction reaches the plan, which re-reads the record', async () => {
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.9, '2026-01-10', getShownErase());
    await addMeasurement('ldl', 2.1, '2026-08-15', getShownErase()); // the latest, and mistyped
    const view = render(<HealthTool />);
    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));

    const editor = openEditor(row(bloodMatrix(view.container), 'LDL cholesterol'), 'last');
    fireEvent.change(editor, { target: { value: '1.9' } });
    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(() => expect(ldlTile(view.container)).toBe('1.9 mmol/L'));
    expect(active(await rowsOf('ldl')).map((m) => m.value).sort()).toEqual([1.9, 3.9]);
    expect(trackProductEvent).toHaveBeenCalledWith('correction_made');
  });

  it('US-04 AC5: a test moved to the day it was drawn changes the plan\'s latest value', async () => {
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.9, '2026-01-10', getShownErase());
    await addMeasurement('ldl', 2.1, '2026-08-15', getShownErase()); // the latest, but drawn last December
    const view = render(<HealthTool />);
    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    showTables(view.container); // the grids sit under the rows (US-62 AC11)

    const header = Array.from(bloodMatrix(view.container).querySelectorAll<HTMLElement>('.bt-cell-movable'))
      .find((b) => b.querySelector('input')!.value === '2026-08-15')!;
    fireEvent.change(header.querySelector('input[type="date"]')!, { target: { value: '2025-12-01' } });
    expect(active(await rowsOf('ldl')).map(day).sort()).toEqual(['2026-01-10', '2026-08-15']); // picking writes nothing
    fireEvent.click(within(view.container.querySelector('.bt-move-panel') as HTMLElement).getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(ldlTile(view.container)).toBe('3.9 mmol/L'));
    expect(await activeOn('ldl')).toEqual([[2.1, '2025-12-01'], [3.9, '2026-01-10']]);
    const moved = (await rowsOf('ldl')).find((m) => day(m) === '2025-12-01')!;
    expect((await rowsOf('ldl')).find((m) => m.id === moved.correctsId)).toMatchObject({ status: 'entered-in-error', recordedAt: expect.stringMatching(/^2026-08-15/) });
    expect(trackProductEvent).toHaveBeenCalledWith('blood_test_moved');
  });

  // Review of 2026-09-24 (D2): a matrix saving two tests cleared its copy of
  // only the last one in `inputs`, and the copy left behind outranked every
  // later correction of the other, in the plan and in the chat.
  it.each([
    ['a tap outside', (container: HTMLElement) => tapOutside(container)],
    ['Enter', (container: HTMLElement) => fireEvent.keyDown(draftInput(bloodMatrix(container), 'HDL cholesterol'), { key: 'Enter' })],
  ])('US-04: after two tests saved together (by %s), correcting one reaches the plan and the chat', async (_how, commit) => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    typeInto(draftInput(bloodMatrix(view.container), 'HDL cholesterol'), '1.4');
    commit(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.2, localToday()]]));
    await waitFor(() => expect(ldlTile(view.container)).toBe('3.2 mmol/L'));

    const editor = openEditor(row(bloodMatrix(view.container), 'LDL cholesterol'), 'last');
    fireEvent.change(editor, { target: { value: '2.1' } });
    fireEvent.keyDown(editor, { key: 'Enter' });

    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[2.1, localToday()]]));
    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    expect(ldlInChat()).toEqual([2.1, 2.1]);
  });

  it('US-04 AC5b: a value typed on the day a test moves to is kept, and nothing moves', async () => {
    await guest({ weight: 82 });
    await addMeasurement('hdl', 1.4, '2026-01-10', getShownErase()); // that day's LDL cell is empty
    await addMeasurement('ldl', 2.1, RIGHT_DAY, getShownErase());
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    showTables(view.container);
    typeInto(backfillInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.0');

    const header = Array.from(bloodMatrix(view.container).querySelectorAll<HTMLElement>('.bt-cell-movable'))
      .find((b) => b.querySelector('input')!.value === RIGHT_DAY)!;
    fireEvent.change(header.querySelector('input[type="date"]')!, { target: { value: '2026-01-10' } });
    fireEvent.click(within(view.container.querySelector('.bt-move-panel') as HTMLElement).getByRole('button', { name: 'Move' }));

    await waitFor(() => expect(view.container.querySelector('.bt-move-status')?.textContent)
      .toBe("Save or clear the values you typed on 10 Jan '26 first."));
    expect(await activeOn('ldl')).toEqual([[2.1, RIGHT_DAY]]);
    expect(backfillInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('3.0');
    expect(trackProductEvent).not.toHaveBeenCalledWith('blood_test_moved');
  });

  it('US-34: a correction made through a connector reaches the plan and the chat', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    typeInto(draftInput(bloodMatrix(view.container), 'HDL cholesterol'), '1.4');
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.2, localToday()]]));

    // The connector corrects the value; the store takes it in and the page re-reads.
    const [saved] = (await loadAllHistory()).filter((m) => m.metricType === 'ldl');
    expect(await correctValue(saved.id, 2.1, getShownErase())).toBe('ok');
    remoteChange();

    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    expect(ldlInChat()).toEqual([2.1, 2.1]);
  });
});

// US-03 AC3: a draft dated onto a saved column and that column's empty cell
// can name one test on one day. That is an error on both cells; neither is
// saved until the user clears one, and the rest of the draft saves.
// (Codex R1, 2026-09-24, found both going to insert; the first fix saved the
// one typed last, a silent pick the review of 2026-09-24 refused.)
describe('US-03 AC3: two cells for one test on one day are an error, never a pick', () => {
  it('in the blood-test matrix', async () => {
    await guest({ weight: 82 });
    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // the column's LDL cell is empty
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const matrix = bloodMatrix(view.container);
    typeInto(backfillInput(matrix, 'LDL cholesterol'), '3.1');
    pickDraftDate(matrix, RIGHT_DAY);
    typeInto(draftInput(matrix, 'LDL cholesterol'), '3.4');
    typeInto(draftInput(matrix, 'Triglycerides'), '1.1'); // an empty slot: added
    typeInto(draftInput(matrix, 'HDL cholesterol'), '1.5'); // a held slot: corrected
    tapOutside(view.container);

    await waitFor(async () => expect(await activeOn('triglycerides')).toEqual([[1.1, RIGHT_DAY]]));
    const hdl = await rowsOf('hdl');
    expect(hdl.map((m) => [m.value, m.status]).sort()).toEqual([[1.4, 'entered-in-error'], [1.5, 'active']]);
    expect(await rowsOf('ldl')).toEqual([]);
    const ldl = row(bloodMatrix(view.container), 'LDL cholesterol');
    expect(within(ldl).getAllByText(SAME_SLOT)).toHaveLength(2);
    expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('3.4');

    typeInto(backfillInput(bloodMatrix(view.container), 'LDL cholesterol'), ''); // settled: the draft's is right
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.4, RIGHT_DAY]]));
    expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).queryByText(SAME_SLOT)).toBeNull();
  });

  // The guest's 2026-09-01 column holds a weight and an empty waist cell.
  it('in the vitals matrix', async () => {
    const view = await returningGuest();
    const vitals = vitalsMatrix(view.container);
    typeInto(backfillInput(vitals, 'Waist'), '91');
    pickDraftDate(vitals, '2026-09-01');
    typeInto(draftInput(vitals, 'Waist'), '90');
    press(view.container.querySelector('.bt-timeline-title') as HTMLElement); // on to the blood tests
    await wait(1000);
    expect(await rowsOf('waist')).toEqual([]);
    expect(within(row(vitalsMatrix(view.container), 'Waist')).getAllByText(SAME_SLOT)).toHaveLength(2);

    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), ''); // the column's is right
    press(view.container.querySelector('.bt-timeline-title') as HTMLElement);
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[91, '2026-09-01']]));
  });
});

describe('the 2026-09-22 feedback: a mistyped "add a blood test"', () => {
  async function addLab(wrap: HTMLElement, { name, value, unit }: { name: string; value: string; unit?: string }) {
    const add = within(wrap).queryByRole('button', { name: /add a blood test/i });
    if (add) fireEvent.click(add);
    const test = within(wrap).getByLabelText('Test') as HTMLSelectElement;
    const catalogued = Array.from(test.options).find((o) => o.textContent === name);
    if (catalogued) {
      fireEvent.change(test, { target: { value: catalogued.value } });
    } else {
      fireEvent.change(test, { target: { value: 'custom' } });
      fireEvent.change(within(wrap).getByLabelText('Test name'), { target: { value: name } });
      fireEvent.change(within(wrap).getByLabelText('Unit'), { target: { value: unit } });
    }
    fireEvent.change(within(wrap).getByLabelText('Value'), { target: { value } });
    fireEvent.click(within(wrap).getByRole('button', { name: /^save$/i }));
  }
  const labRows = async (key: string) => (await recordOnDisk()).labValues.filter((l) => l.metricName.toLowerCase() === key);

  it('US-21 AC5: a mistyped value is corrected in place: a correction, never a second row', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    const wrap = await shown<HTMLElement>(view.container, '.alr-wrap');
    showTables(view.container);

    await addLab(wrap, { name: 'Feritin', value: '45', unit: 'ug/L' });
    fireEvent.click(await within(wrap).findByRole('button', { name: /Other tests/ }));

    const editor = openEditor(row(wrap.querySelector('.alr-matrix') as HTMLElement, 'Feritin'));
    fireEvent.change(editor, { target: { value: '54' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(async () => expect(active(await labRows('feritin')).map((l) => l.value)).toEqual([54]));
    const feritin = await labRows('feritin'); // rows sit in id order, not typing order
    const typo = feritin.find((l) => l.value === 45)!;
    const fixed = feritin.find((l) => l.value === 54)!;
    expect(typo).toMatchObject({ value: 45, status: 'entered-in-error' });
    expect(fixed).toMatchObject({ value: 54, status: 'active', correctsId: typo.id, recordedAt: typo.recordedAt, source: 'manual_correction' });
  });

  // Codex R2 (2026-09-24): the editor saves 150 ms after a click-away, and
  // closing the group unmounted it first, taking the correction with it.
  it('US-21 AC5: a correction clicked away onto its group\'s header, which closes the group, is written', async () => {
    await guest({ weight: 82 });
    await seedOpenLabValues([{ metricName: 'Feritin', value: 45, unit: 'ug/L', recordedAt: `${localToday()}T00:00:00.000Z`, source: 'manual' }]);
    const view = render(<HealthTool />);
    const wrap = await shown<HTMLElement>(view.container, '.alr-wrap');
    showTables(view.container);
    const header = await within(wrap).findByRole('button', { name: /Other tests/ });
    fireEvent.click(header);

    const editor = openEditor(row(wrap.querySelector('.alr-matrix') as HTMLElement, 'Feritin'));
    fireEvent.change(editor, { target: { value: '54' } });
    act(() => header.focus()); // the press on the header takes the focus: the editor blurs
    fireEvent.click(header); // and the group closes at once

    await waitFor(async () => expect(active(await labRows('feritin')).map((l) => l.value)).toEqual([54]));
    fireEvent.click(header);
    expect(within(wrap.querySelector('.alr-matrix') as HTMLElement).getByText('54')).toBeTruthy();
  });

  it('US-21 AC13: the same test twice on one day offers Replace, and Replace is a correction', async () => {
    await guest({ weight: 82 });
    await seedOpenLabValues([{ metricName: 'ferritin', value: 45, unit: 'µg/L', recordedAt: `${localToday()}T00:00:00.000Z`, source: 'manual' }]);
    const view = render(<HealthTool />);
    const wrap = await shown<HTMLElement>(view.container, '.alr-wrap');
    showTables(view.container);

    await addLab(wrap, { name: 'Ferritin', value: '54' });
    const replace = await within(wrap).findByRole('button', { name: 'Replace 45 µg/L with 54' });
    fireEvent.click(replace);

    await waitFor(async () => expect(active(await labRows('ferritin')).map((l) => l.value)).toEqual([54]));
    const ferritin = await labRows('ferritin');
    const old = ferritin.find((l) => l.value === 45)!;
    const replacement = ferritin.find((l) => l.value === 54)!;
    expect(old.status).toBe('entered-in-error');
    expect(replacement).toMatchObject({ correctsId: old.id, recordedAt: old.recordedAt, source: 'manual_correction' });
    expect(trackProductEvent).toHaveBeenCalledWith('correction_made');
  });
});

describe('the 2026-09-22 feedback: edits that added new things instead', () => {
  it('US-03 AC3: a same-day fix to a weight replaces it, says so, and an unchanged value writes nothing', async () => {
    const view = await firstWeight('82', { born: false });

    // The user spots the typo and types over it in the box that holds it.
    const again = await openToday(view);
    expect(again.value).toBe('82');
    expect(weightReference(view)).toBeNull();
    typeInto(again, '84');
    expect(weightReference(view)).toBe('Replaces 82 kg');
    act(() => again.blur());
    await wait(600);

    await waitFor(async () => expect(active(await rowsOf('weight')).map((m) => m.value)).toEqual([84]));
    const both = await rowsOf('weight');
    const first = both.find((m) => m.value === 82)!;
    const fix = both.find((m) => m.value === 84)!;
    expect(first.status).toBe('entered-in-error');
    expect(fix).toMatchObject({ correctsId: first.id, recordedAt: first.recordedAt, source: 'manual_correction' });

    // The box holds the corrected value. The same number again is not a
    // change: the save takes it out of the form, and nothing is written.
    const same = await openToday(view);
    await waitFor(() => expect(same.value).toBe('84'));
    typeInto(same, ''); // cleared, then typed again
    typeInto(same, '84');
    expect(weightReference(view)).toBe('Replaces 84 kg');
    act(() => same.blur());
    await wait(600);
    await waitFor(() => expect(weightReference(view)).toBeNull());
    expect(same.value).toBe('84');
    expect(await rowsOf('weight')).toHaveLength(2);
  });

  // Codex R2 (2026-09-25, round 7): the first-time fields asked "changes
  // nothing" in the unit on screen at the save, not the unit the number was
  // typed in. Round 5 fixed only the vitals matrix.
  it('US-03 AC3: in the first-time fields, today\'s weight re-entered as shown in lb, then switched back to kg before the save, writes nothing; a new number is a correction, exactly', async () => {
    const view = await firstWeight('84', { born: false });

    // Open today's weight, switch it to lb, type, and switch back to kg while
    // the save still waits.
    const unitPill = () => view.container.querySelector('label[for="weightKg"] .unit-toggle-pill') as HTMLElement;
    async function typeInLbThenSwitchBack(typed: string) {
      const field = await openToday(view);
      fireEvent.click(unitPill()); // kg → lb
      typeInto(field, ''); // cleared, then typed again
      typeInto(field, typed);
      expect(weightReference(view)).toMatch(/^Replaces \d+ lbs$/);
      act(() => field.blur());
      fireEvent.click(unitPill()); // lb → kg, while the save waits
      await wait(600);
      await waitFor(() => expect(weightReference(view)).toBeNull()); // the save took it out of the form
    }

    await typeInLbThenSwitchBack(formatDisplayValue('weight', 84, 'conventional')); // 185, as shown
    expect((await rowsOf('weight')).map((m) => [m.value, m.status])).toEqual([[84, 'active']]);

    await typeInLbThenSwitchBack('190');
    expect(await activeOn('weight')).toEqual([[toCanonicalValue('weight', 190, 'conventional'), localToday()]]);
  });

  // Round 7 review: the chat fills a first-time field from the unit the user
  // stated, and the field kept the unit on screen instead.
  it('US-03 AC3: in the first-time fields, the chat\'s 185 lb over today\'s 84 kg, shown in kg, writes nothing', async () => {
    const view = await firstWeight('84', { born: false });

    act(() => chat.proposeEdit!([{ kind: 'field', field: 'weightKg', displayValue: 185, unitSystem: 'conventional', date: null }]));
    await waitFor(() => expect(chat.context?.weightKg).toBe(toCanonicalValue('weight', 185, 'conventional')));
    savePdf(view); // saves what the fields hold
    await wait(1500);
    expect((await rowsOf('weight')).map((m) => [m.value, m.status])).toEqual([[84, 'active']]);
  });

  // US-54 AC5b now covers the web: the plan leaves a future birth month out and says why.
  it('US-54 AC5b: a birth month after this one shows the rule under the month; this month does not', async () => {
    vi.setSystemTime(new Date('2026-09-01T09:00:00.000Z'));
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    const rule = 'Your birth month cannot be in the future.';
    const shownRule = () => [...view.container.querySelectorAll('.error-message')].filter((e) => e.textContent === rule);
    await waitFor(() => openSettings(view.container)); // About you sits in Settings (US-62 AC24)
    await shown(view.container, '.about-row');
    openAboutYou(view.container);

    fireEvent.change(await shown<HTMLSelectElement>(view.container, '#birthMonth'), { target: { value: '10' } });
    fireEvent.change(await shown<HTMLInputElement>(view.container, '#birthYear'), { target: { value: '2026' } });
    await waitFor(() => expect(shownRule()).toHaveLength(1));

    fireEvent.change(view.container.querySelector('#birthMonth')!, { target: { value: '9' } });
    await waitFor(() => expect(shownRule()).toHaveLength(0));
  });

  // US-02 AC8 (Brad 2026-10-30, adversary N1): the plan judges a pair only
  // within one day. Monday 150/100, then a lone systolic 98 on Tuesday: the
  // plan reads 98/100 from two days and keeps its blood pressure card.
  it('US-02 AC8: halves from different days are not judged: 98 then 100 from the day before still gives the BP card', async () => {
    await guest();
    await addPressure(150, 100, '2026-10-26');
    await placeHalfAlone('systolic_bp', 98, '2026-10-27', true); // alone, as a record from before US-02 AC16 holds one
    expect(await activeOn('systolic_bp')).toEqual([[150, '2026-10-26'], [98, '2026-10-27']]);
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.textContent).toContain('Blood pressure in the stage 2 range'));
    expect(view.container.textContent).not.toContain('The top number (systolic) must be higher than the bottom number (diastolic).');
  });

  // Cleanup review of 2026-09-25: a save took each field it saved out of the
  // form by name, so a number typed there while the save ran went with it.
  it('US-03 AC3: a weight typed into its first-time field while that field\'s save runs stays in the form, and is saved next', async () => {
    const view = await boxWithWholeForm(); // the weight box beside the height, and the whole form's "Saving…"
    const field = await openToday(view);
    const release = holdNextCorrection();
    await typeAndLeave(field, '84'); // its save starts, and holds as it writes
    expect(view.getByText('Saving…')).toBeTruthy();
    typeInto(field, '85'); // back in the field while the save runs
    release();
    await waitFor(() => expect(view.queryByText('Saving…')).toBeNull());
    expect(await activeOn('weight')).toEqual([[84, localToday()]]);
    expect(chat.context?.weightKg).toBe(85);
    expect((view.container.querySelector('#weightKg') as HTMLInputElement).value).toBe('85');

    act(() => field.blur()); // leaving saves it
    await wait(600);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[85, localToday()]]));
  });

  it('US-34 AC4: a change arriving while a weight is being typed keeps the typed weight', async () => {
    await guest();
    const view = render(<HealthTool />);
    const weight = await shown<HTMLInputElement>(view.container, '#weightKg');
    typeInto(weight, '82');

    // The record changed under the page (the demographics form is clean).
    remoteChange();
    await wait(50);
    fireEvent.blur(weight);
    await wait(600);

    await waitFor(async () => expect(active(await rowsOf('weight')).map((m) => m.value)).toEqual([82]));
  });

  // The reload keeps only the field being typed in. A field the user has
  // left waits 500 ms for its save; a change arriving in that time must not
  // take the value with it.
  it('US-34 AC4: a weight the user left, its save still waiting when a change arrives, is saved', async () => {
    await guest();
    const view = render(<HealthTool />);
    const weight = await shown<HTMLInputElement>(view.container, '#weightKg');
    typeInto(weight, '82');
    act(() => weight.blur());
    remoteChange();
    await wait(600);

    await waitFor(async () => expect(active(await rowsOf('weight')).map((m) => m.value)).toEqual([82]));
  });

  // The profile saves 500 ms after its last edit, and that save lets in a
  // change held back while the profile was unsaved. Typing in a matrix is no
  // profile edit, so it never pushes that save back.
  it('US-34 AC4: a height edit saves 500 ms later, letting in the change it held back, while the user types on in a matrix', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    editHeight(view.container);
    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // another writer, while the height is unsaved
    remoteChange(); // held
    const ldl = draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    for (const typed of ['3', '3.1', '3.2', '3.3', '3.4']) { // a keystroke every 300 ms
      typeInto(ldl, typed);
      await wait(300);
    }
    expect((await recordOnDisk()).profile.heightCm).toBe(178.5);
    expect(chat.context?.hdlC).toBe(1.4);
  });
});

// Cleanup review of 2026-09-25: each edit in one chat reply spread the same
// copy of the form, so a reply carrying two edits for the form's own fields kept only
// the last.
describe('US-16 AC1: before the whole form, one chat reply\'s edits all wait', () => {
  const propose = (fields: Record<string, number>) => act(() => chat.proposeEdit!(Object.entries(fields).map(([field, displayValue]) =>
    ({ kind: 'field', field, displayValue, unitSystem: 'si', date: null }) as ProposedEdit)));

  // H72 (owner's ruling, 2026-11-13): the waiting pair is not confirmed, so no save takes it; both halves
  // reach the grid when the form opens, for the person to confirm.
  it('one reply carrying a blood pressure ("120/80") keeps both; a save saves neither, and both wait in the grid once the form opens', async () => {
    await guest(); // stage 1, the weight missing: no grid yet, so the edits wait
    const view = render(<HealthTool />);
    const box = await shown<HTMLInputElement>(view.container, '#weightKg');
    propose({ systolicBp: 120, diastolicBp: 80 });
    savePdf(view);
    await wait(1000);
    expect([...await rowsOf('systolic_bp'), ...await rowsOf('diastolic_bp')]).toEqual([]);

    await typeAndLeave(box, '84'); // the last answer: the whole form opens
    await waitFor(() => expect([bpHalf(vitalsMatrix(view.container), 'Systolic').value, bpHalf(vitalsMatrix(view.container), 'Diastolic').value]).toEqual(['120', '80']));
    expect([...await rowsOf('systolic_bp'), ...await rowsOf('diastolic_bp')]).toEqual([]);
  });

  // R1 (owner's ruling, 2026-11-13): the reply's weight is the last answer, so the whole form opens and the
  // waist moves into the grid, unsaved; the save saves the weight alone.
  it('one reply carrying a weight and a waist: both land; the weight that opens the form saves, the waist waits in the grid', async () => {
    await guest();
    const view = render(<HealthTool />);
    await shown(view.container, '#weightKg');
    propose({ weightKg: 84, waistCm: 90 });
    await waitFor(() => expect(draftInput(vitalsMatrix(view.container), 'Waist').value).toBe('90'));
    expect(chat.context?.weightKg).toBe(84);

    savePdf(view);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, localToday()]]));
    await wait(300);
    expect(await activeOn('waist')).toEqual([]);
    expect(draftInput(vitalsMatrix(view.container), 'Waist').value).toBe('90');
  });
});

// Brad, 2026-11-13: a value drives the plan only once the person has
// confirmed it. "A. When the grid saves (leaving the grid, Enter, or the
// tick)." Until then the plan and the chat read the record.
describe('US-03 AC6, US-16 AC1 (Brad 2026-11-13): only a saved value drives the plan and the chat', () => {
  const propose = (fields: Record<string, number>) => act(() => chat.proposeEdit!(Object.entries(fields).map(([field, displayValue]) =>
    ({ kind: 'field', field, displayValue, unitSystem: 'si', date: null }) as ProposedEdit)));
  const cue = (view: RenderResult) => view.queryByRole('button', { name: 'Unsaved values: review' });

  it('US-03 AC6 (Brad 2026-11-13): a weight typed in the vitals grid leaves the plan and the chat to the record until the grid is left; the saved value then drives both', async () => {
    const view = await returningGuest(); // 82 kg on 1 Sep
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    await wait(200);
    expect(chat.context?.weightKg).toBe(82);
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01']]);

    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]));
    await waitFor(() => expect(chat.context?.weightKg).toBe(84));
  });

  it('US-03 AC6: half a blood pressure in the vitals grid drives nothing; the record\'s pair stays in the plan and the chat', async () => {
    await guest({ weight: 82 });
    await addPressure(130, 85, '2026-09-01');
    const view = await secondVisit();
    await waitFor(() => expect([chat.context?.systolicBp, chat.context?.diastolicBp]).toEqual([130, 85]));
    typeInto(bpHalf(vitalsMatrix(view.container), 'Systolic'), '150');
    await wait(200);
    expect([chat.context?.systolicBp, chat.context?.diastolicBp]).toEqual([130, 85]);

    leaveVitals(view.container); // half a pair cannot save
    await wait(1000);
    expect([chat.context?.systolicBp, chat.context?.diastolicBp]).toEqual([130, 85]);
    expect(await activeOn('systolic_bp')).toEqual([[130, '2026-09-01']]);

    typeInto(bpHalf(vitalsMatrix(view.container), 'Diastolic'), '95'); // the pair whole
    leaveVitals(view.container); // the grid saves: the pair now drives both
    await waitFor(async () => expect(await activeOn('systolic_bp')).toEqual([[130, '2026-09-01'], [150, localToday()]]));
    await waitFor(() => expect([chat.context?.systolicBp, chat.context?.diastolicBp]).toEqual([150, 95]));
  });

  it('US-16 AC1: a chat LDL handed to the blood-test grid drives nothing until the person confirms it; the Unsaved values cue shows', async () => {
    const view = await ldlOnRecord(3.9, '2026-09-10');
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose({ ldlC: 2.1 });
    const cell = () => draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    await waitFor(() => expect(cell().value).toBe('2.1'));
    await wait(200);
    expect(ldlTile(view.container)).toBe('3.9 mmol/L');
    expect(ldlInChat()).toEqual([3.9, 3.9]);
    expect(await activeOn('ldl')).toEqual([[3.9, '2026-09-10']]);
    // On a desktop the table opens on the chat's value (US-62 AC11); shown as rows, the cue says it waits.
    fireEvent.click(within(view.container.querySelectorAll<HTMLElement>('.md-table')[0]).getByRole('button', { name: '‹ Show as rows' }));
    expect(cue(view)).toBeTruthy();
    expect(ldlTile(view.container)).toBe('3.9 mmol/L');

    press(cell());
    fireEvent.keyDown(cell(), { key: 'Enter' }); // the person confirms it
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[2.1, localToday()], [3.9, '2026-09-10']]));
    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    expect(ldlInChat()).toEqual([2.1, 2.1]);
  });

  it('US-16 AC1 (R1): a chat waist sent before the form opens drives neither the plan nor the chat; after the hand-over it waits in the grid', async () => {
    await guest(); // the weight missing: no grid yet
    const view = render(<HealthTool />);
    const box = await shown<HTMLInputElement>(view.container, '#weightKg');
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose({ waistCm: 90 });
    await wait(200);
    expect(chat.context?.waistCm).toBeUndefined();

    await typeAndLeave(box, '84'); // the last answer: the whole form opens
    await waitFor(() => expect(draftInput(vitalsMatrix(view.container), 'Waist').value).toBe('90'));
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, localToday()]]));
    await wait(200);
    expect(chat.context?.waistCm).toBeUndefined();
    expect(await rowsOf('waist')).toEqual([]);

    // Positive control (H409): confirmed, the same waist saves and reaches the chat, so both checks above can see it.
    const cell = draftInput(vitalsMatrix(view.container), 'Waist');
    press(cell);
    fireEvent.keyDown(cell, { key: 'Enter' });
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[90, localToday()]]));
    await waitFor(() => expect(chat.context?.waistCm).toBe(90));
  });

  // PR 1579 F1: a whole re-read rebuilt the form from the record, so the waiting waist and pressure went.
  it('US-16 AC1 (F1): a chat waist and pressure waiting before the form opens survive another device\'s change; the grid still receives them, unsaved', async () => {
    await guest(); // the weight missing: no grid yet
    const view = render(<HealthTool />);
    const box = await shown<HTMLInputElement>(view.container, '#weightKg');
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose({ waistCm: 90, systolicBp: 120, diastolicBp: 80 });

    await addMeasurement('ldl', 3.0, '2026-09-01', getShownErase()); // another device's write; the page re-reads the whole record
    await flushRoadmapStore();
    remoteChange();
    await waitFor(() => expect(ldlInChat()).toEqual([3, 3]));
    expect([chat.context?.waistCm, chat.context?.systolicBp]).toEqual([undefined, undefined]); // waiting drives nothing

    await typeAndLeave(box, '84'); // the last answer: the whole form opens
    const vitals = () => vitalsMatrix(view.container);
    await waitFor(() => expect(draftInput(vitals(), 'Waist').value).toBe('90'));
    expect([bpHalf(vitals(), 'Systolic').value, bpHalf(vitals(), 'Diastolic').value]).toEqual(['120', '80']);
    await wait(300);
    expect([...await rowsOf('waist'), ...await rowsOf('systolic_bp'), ...await rowsOf('diastolic_bp')]).toEqual([]);
    expect(chat.context?.waistCm).toBeUndefined();

    // Positive control (H409): confirmed, the same waist saves and reaches the chat, so the checks above can see it.
    press(draftInput(vitals(), 'Waist'));
    fireEvent.keyDown(draftInput(vitals(), 'Waist'), { key: 'Enter' });
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[90, localToday()]]));
    await waitFor(() => expect(chat.context?.waistCm).toBe(90));
  });

  // H72: the fields' save read a waiting chat waist or pressure out of the
  // form and wrote it under today, though the person never confirmed it.
  it('US-16 AC1 (R1): a weight-box save before the form opens writes no waiting chat waist or pressure', async () => {
    await guest({ born: false }); // the weight box stays beside the height: the form does not open
    const view = render(<HealthTool />);
    const box = await shown<HTMLInputElement>(view.container, '#weightKg');
    await waitFor(() => expect(chat.proposeEdit).toBeTruthy());
    propose({ waistCm: 90, systolicBp: 120, diastolicBp: 80 });
    await typeAndLeave(box, '84');
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, localToday()]]));
    await wait(300);
    expect([...await rowsOf('waist'), ...await rowsOf('systolic_bp'), ...await rowsOf('diastolic_bp')]).toEqual([]);

    // Positive control (H409): the waist and pressure were waiting in the form at that save. Another device's
    // blood test opens the whole form, and the grid receives them.
    await addMeasurement('ldl', 3.0, '2026-09-01', getShownErase());
    remoteChange();
    const vitals = () => vitalsMatrix(view.container);
    await waitFor(() => expect(draftInput(vitals(), 'Waist').value).toBe('90'));
    expect([bpHalf(vitals(), 'Systolic').value, bpHalf(vitals(), 'Diastolic').value]).toEqual(['120', '80']);
  });
});

describe('US-03 AC5: a matrix commits what is typed when you leave it; the page hiding keeps the draft', () => {
  it('the vitals matrix commits when you leave it, never while you move between its cells', async () => {
    const view = await returningGuest();
    const vitals = vitalsMatrix(view.container);
    typeInto(draftInput(vitals, 'Waist'), '90');
    typeInto(bpHalf(vitals, 'Systolic'), '120');
    typeInto(bpHalf(vitals, 'Diastolic'), '80');
    await wait(5000);
    expect([...await rowsOf('waist'), ...await rowsOf('systolic_bp')]).toEqual([]);

    press(view.container.querySelector('.bt-timeline-title') as HTMLElement); // on to the blood tests
    await waitFor(async () => expect(active(await rowsOf('waist')).map((m) => m.value)).toEqual([90]));
    expect(active(await rowsOf('systolic_bp')).map((m) => m.value)).toEqual([120]);
    expect(active(await rowsOf('diastolic_bp')).map((m) => m.value)).toEqual([80]);
  });

  // Review of 2026-09-24 (D3): a hidden page used to save both matrices, and
  // a draft was cleared as soon as its save began. On a cloud backend the
  // upload of a page put away never finished, and the typed values were gone
  // from the device and from the cloud.
  it('the page hiding mid-entry writes nothing; the draft is there when it comes back, and after a reload', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '90');
    hidePage();
    await wait(5000);
    expect(await rowsOf('waist')).toEqual([]);
    showPage();
    expect(draftInput(vitalsMatrix(view.container), 'Waist').value).toBe('90');

    view.unmount(); // the phone had put the page away for good: it loads again
    const again = render(<HealthTool />);
    await shown(again.container, '.bt-vitals-card');
    expect(draftInput(vitalsMatrix(again.container), 'Waist').value).toBe('90');

    // The same for the blood tests, the waist still waiting in its draft.
    typeInto(draftInput(bloodMatrix(again.container), 'LDL cholesterol'), '3.2');
    hidePage();
    await wait(5000);
    showPage();
    again.unmount();
    const third = render(<HealthTool />);
    await shown(third.container, '.bt-vitals-card');
    expect(draftInput(bloodMatrix(third.container), 'LDL cholesterol').value).toBe('3.2');
    expect(draftInput(vitalsMatrix(third.container), 'Waist').value).toBe('90');
    expect([...await rowsOf('waist'), ...await rowsOf('ldl')]).toEqual([]);
  });

  it('on a cloud backend whose upload never finishes, the page hiding keeps the typed value on the device and writes nothing', async () => {
    class HangingAdapter extends MemoryAdapter {
      hang = false;
      writes = 0;
      async write(...args: Parameters<MemoryAdapter['write']>) {
        if (!this.hang) return super.write(...args);
        this.writes++;
        return new Promise<never>(() => {}); // a page put away: the upload never lands
      }
    }
    const cloud = new MemoryCloud();
    const adapter = new HangingAdapter(cloud);
    localStorage.setItem(BACKEND_KEY, 'memory'); // a cloud page runs with its backend remembered: its drafts are its own
    await initRoadmapStore(adapter);
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 82, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');

    adapter.hang = true;
    hidePage();
    await wait(5000);
    expect((await loadAllHistory()).filter((m) => m.metricType === 'ldl')).toEqual([]);
    expect(adapter.writes).toBe(0);
    const inCloud = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(toOldShape(inCloud).measurements.filter((m) => m.metricType === 'ldl')).toEqual([]);
    adapter.hang = false;

    view.unmount(); // the page comes back from the device
    showPage();
    const again = render(<HealthTool />);
    await shown(again.container, '.bt-timeline-title');
    expect(draftInput(bloodMatrix(again.container), 'LDL cholesterol').value).toBe('3.2');
  });

  // The draft outlives the page, so a saved column's empty cell can be filled
  // elsewhere while what was typed into it waits. That cell is gone from the
  // screen: what was typed never commits, and never corrects the new value.
  it('a value typed into a cell another device filled since is never committed over it', async () => {
    const view = await returningGuest(); // 2026-09-01 holds a weight; its waist cell is empty
    typeInto(backfillInput(vitalsMatrix(view.container), 'Waist'), '91');
    hidePage();
    await wait(1000);
    showPage();
    await addMeasurement('waist', 88, '2026-09-01', getShownErase()); // a connector, meanwhile
    remoteChange();
    await waitFor(() => expect(backfillInput(vitalsMatrix(view.container), 'Waist')).toBeNull());

    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    press(view.container.querySelector('.bt-timeline-title') as HTMLElement); // leave
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]));
    expect(await rowsOf('waist')).toMatchObject([{ value: 88, status: 'active' }]);
  });

  // Review of 2026-09-24: iOS keeps the focus in a cell after a tap on blank
  // space. A second value typed there, with no new tap, still commits on the
  // next leave.
  it('after a commit, a value typed into the cell that kept the focus commits on the next leave', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const ldl = draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    typeInto(ldl, '3.2');
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.2, localToday()]]));

    expect(document.activeElement).toBe(draftInput(bloodMatrix(view.container), 'LDL cholesterol'));
    typeWithoutTap(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.5');
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.5, localToday()]]));
  });

  // Review of 2026-09-24: the vitals draft rewrote what was typed to the
  // display's precision, and saved the rounded number.
  it('the vitals draft keeps what was typed, and saves that number', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '90.4');
    await wait(50);
    expect(draftInput(vitalsMatrix(view.container), 'Waist').value).toBe('90.4');
    press(view.container.querySelector('.bt-timeline-title') as HTMLElement);
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[90.4, localToday()]]));
  });

  // Review of 2026-09-24 (round 3): a unit switch rewrote only the draft
  // column, rounded to the display, so 84 kg saved as 83.9 after a trip to
  // lb and back, and a backfill kept its number under the new unit: 80 kg
  // became 80 lb. A switch re-expresses the same quantity in every typed
  // cell, and the commit is the quantity typed, never the rounded display.
  it('a unit switch re-expresses a typed weight: the number meant is the number saved', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    toggleChip(vitalsMatrix(view.container), 'Weight'); // kg → lb
    await wait(50);
    expect(draftInput(vitalsMatrix(view.container), 'Weight').value).toBe('185');
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]));
  });

  it.each([
    ['Waist', 'waist', '90.4', 90.4],
    ['Weight', 'weight', '84', 84],
  ])('%s typed, switched to the other unit and back, reads as typed and saves exactly that', async (label, metric, typed, saved) => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), label), typed);
    toggleChip(vitalsMatrix(view.container), label);
    await wait(50);
    toggleChip(vitalsMatrix(view.container), label);
    await wait(50);
    expect(draftInput(vitalsMatrix(view.container), label).value).toBe(typed);
    leaveVitals(view.container);
    await waitFor(async () => expect((await activeOn(metric)).filter(([, d]) => d === localToday())).toEqual([[saved, localToday()]]));
  });

  it('a backfill typed in kg and switched to lb is saved as the kilograms typed', async () => {
    await guest({ weight: 82 });
    await addMeasurement('waist', 90, '2026-08-20', getShownErase()); // the 20 Aug column has an empty weight cell
    const view = await secondVisit();
    typeInto(backfillInput(vitalsMatrix(view.container), 'Weight'), '80');
    toggleChip(vitalsMatrix(view.container), 'Weight'); // kg → lb
    await wait(50);
    expect(backfillInput(vitalsMatrix(view.container), 'Weight').value).toBe('176');
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[80, '2026-08-20'], [82, '2026-09-01']]));
  });

  // Codex R2 (2026-09-24, round 5): "changes nothing" was asked in the unit
  // on screen at the commit, not the unit the number was typed in.
  it('US-03 AC3: today\'s weight re-entered as shown in lb, then switched back to kg, writes nothing; a new number is a correction, exactly', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]));

    toggleChip(vitalsMatrix(view.container), 'Weight'); // kg → lb: today's 84 kg reads 185
    await wait(50);
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), formatDisplayValue('weight', 84, 'conventional'));
    toggleChip(vitalsMatrix(view.container), 'Weight'); // back to kg, then leave
    await wait(50);
    leaveVitals(view.container);
    await wait(1000);
    expect(await rowsOf('weight')).toHaveLength(2);

    toggleChip(vitalsMatrix(view.container), 'Weight'); // lb
    await wait(50);
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '190');
    toggleChip(vitalsMatrix(view.container), 'Weight'); // kg
    await wait(50);
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [toCanonicalValue('weight', 190, 'conventional'), localToday()]]));
  });

  // Cleanup review of 2026-09-25 (the rest of Codex R2): the chat's pre-fill
  // typed its number into the matrix converted to the cell's unit and rounded
  // to the display, and the commit saved the rounded number.
  it('US-03 AC3: the chat\'s 185 lb over today\'s 84 kg, in the vitals matrix shown in kg, writes nothing; a new number is a correction, exactly', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]));

    async function chatSaysLb(lb: number) {
      act(() => chat.proposeEdit!([{ kind: 'field', field: 'weightKg', displayValue: lb, unitSystem: 'conventional', date: null }]));
      const weight = draftInput(vitalsMatrix(view.container), 'Weight');
      expect(weight.value).toBe(formatDisplayValue('weight', toCanonicalValue('weight', lb, 'conventional'), 'si')); // shown in kg
      press(weight); // the user looks it over, then leaves
      leaveVitals(view.container);
      await wait(1000);
    }
    await chatSaysLb(185);
    expect(await rowsOf('weight')).toHaveLength(2);

    await chatSaysLb(190);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [toCanonicalValue('weight', 190, 'conventional'), localToday()]]));
  });

  // Codex R2 (2026-09-24): an upload flushed the blood-test draft only, and a
  // vitals draft restored from the device waited through the extraction.
  it('starting a lab upload commits a vitals draft restored from the device, before any file is read', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '90');
    hidePage();
    await wait(500);
    showPage();
    view.unmount();
    const again = render(<HealthTool />);
    await shown(again.container, '.bt-vitals-card');
    expect(await rowsOf('waist')).toEqual([]);

    await uploadStarts();
    expect(await activeOn('waist')).toEqual([[90, localToday()]]);
  });
});

// Review of 2026-09-24 (D1): after a vitals save, the copies of the saved
// values in `inputs` were not all cleared, and Save as PDF saved what was left
// under today through the field path, whatever day the draft was dated.
describe('leftover form state never writes a value', () => {
  it('correct today\'s waist to 92, then Save as PDF: 92 stays', async () => {
    const view = await returningGuest();
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '90');
    press(view.container.querySelector('.bt-timeline-title') as HTMLElement); // leave: saved under today
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[90, localToday()]]));

    const editor = openEditor(row(vitalsMatrix(view.container), 'Waist'), 'last');
    fireEvent.change(editor, { target: { value: '92' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[92, localToday()]]));

    savePdf(view);
    await wait(1500);
    expect(await activeOn('waist')).toEqual([[92, localToday()]]);
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]);
  });

  it('a vitals draft dated 20 Aug is saved on 20 Aug only; its invalid cell stays; Save as PDF writes nothing', async () => {
    await guest({ weight: 82 });
    await addMeasurement('waist', 90, localToday(), getShownErase());
    const view = await secondVisit();
    pickDraftDate(vitalsMatrix(view.container), '2026-08-20');
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '95');
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '1'); // on its way to a number; not one yet

    savePdf(view); // the press leaves the matrix: its valid cells are saved
    await waitFor(async () => expect(await activeOn('waist')).toEqual([[90, localToday()], [95, '2026-08-20']]));
    const weight = draftInput(vitalsMatrix(view.container), 'Weight');
    expect(weight.value).toBe('1');
    expect(weight.getAttribute('aria-invalid')).toBe('true');

    savePdf(view); // much later
    await wait(1500);
    expect(await activeOn('waist')).toEqual([[90, localToday()], [95, '2026-08-20']]);
    expect((await rowsOf('waist')).every((m) => m.status === 'active')).toBe(true);
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01']]);
  });

  // An upload's start runs the first-time fields' save, whatever they hold.
  // A matrix's draft is not in the form, so that save never sees it. Half a
  // blood pressure drives nothing (US-03 AC6), and no commit can save it.
  it('half a blood pressure in the vitals matrix drives nothing; the fields\' save as an upload starts writes nothing', async () => {
    const view = await returningGuest();
    typeInto(bpHalf(vitalsMatrix(view.container), 'Systolic'), '150');
    await wait(200);
    expect(chat.context?.systolicBp).toBeUndefined();

    await uploadStarts();
    await wait(1000);
    expect([...await rowsOf('systolic_bp'), ...await rowsOf('diastolic_bp')]).toEqual([]);

    typeInto(bpHalf(vitalsMatrix(view.container), 'Diastolic'), '95'); // the pair whole
    leaveVitals(view.container); // the grid saves: the pair now drives the chat
    await waitFor(() => expect([chat.context?.systolicBp, chat.context?.diastolicBp]).toEqual([150, 95]));
  });
});

// A phone turned across 768 px builds the form again. Once a vital is saved,
// the new form shows the vitals as a matrix, and a first-time value typed but
// not yet left is on screen nowhere. The user typed it, so the next save of
// the fields writes it (2026-09-25; it was never written before).
/** The onboarding's weight typed beside the height (stage 3), then another
 *  device's blood test opens the whole form: the box stays for the visit. */
async function boxWithWholeForm(): Promise<RenderResult> {
  const view = await firstWeight('82', { born: false });
  await addMeasurement('ldl', 3.0, RIGHT_DAY, getShownErase());
  remoteChange();
  await shown(view.container, '.bt-timeline-title');
  return view;
}

describe('US-03 AC3: a weight typed in the box the form was built again without', () => {
  // Since H71 (2026-11-13) the onboarding's weight box is the one first-time field.
  it('is written under today by the next save of the box', async () => {
    const turnPhone = rotatablePhone();
    const view = await boxWithWholeForm();
    typeInto(await openToday(view), '84'); // not left
    await turnPhone(); // portrait: the form is built again, the weight a row
    await shown(view.container, '.bt-vitals-card');
    expect(view.container.querySelector('#weightKg')).toBeNull();
    await wait(600);
    expect(await activeOn('weight')).toEqual([[82, localToday()]]);

    // Save as PDF sits at the foot of My health, the tab already shown (US-62 AC26).
    savePdf(view);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, localToday()]]));
  });

  // Only the box's own save takes a value out of the form. A matrix's save
  // of the same number, for another day, is not the value typed there.
  it('survives a matrix saving the same number for another day, and is written by the next save of the box', async () => {
    const turnPhone = rotatablePhone();
    const view = await boxWithWholeForm();
    typeInto(await openToday(view), '84'); // not left
    await turnPhone(); // portrait: the form is built again, the weight in the matrix
    await shown(view.container, '.bt-vitals-card');
    await wait(600);
    expect(await activeOn('weight')).toEqual([[82, localToday()]]);

    pickDraftDate(vitalsMatrix(view.container), '2026-09-10');
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    leaveVitals(view.container);
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, '2026-09-10'], [82, localToday()]].sort()));

    await uploadStarts(); // saves the box's value
    await waitFor(async () => expect(await activeOn('weight')).toEqual([[84, '2026-09-10'], [84, localToday()]].sort()));
  });
});

// Review of 2026-09-24, round 3, and Codex R1: a value on screen can change
// under the user, another device or a connector writing to the same record.
describe('another writer changes a value the user is working on', () => {
  const CHANGED = 'This value changed on another device, so your edit was not saved.';

  it('US-04: an editor left open on a value corrected elsewhere writes nothing on the click away, and says so', async () => {
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.0, RIGHT_DAY, getShownErase());
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const editor = openEditor(row(bloodMatrix(view.container), 'LDL cholesterol'));
    expect(editor.value).toBe('3.0');

    const [saved] = (await loadAllHistory()).filter((m) => m.metricType === 'ldl');
    expect(await correctValue(saved.id, 2.5, getShownErase())).toBe('ok'); // a connector, meanwhile
    remoteChange();
    await wait(500);
    act(() => editor.blur()); // the user clicks away
    await wait(500);

    expect(await activeOn('ldl')).toEqual([[2.5, RIGHT_DAY]]);
    const ldl = row(bloodMatrix(view.container), 'LDL cholesterol');
    expect(ldl.querySelector('.bt-cell-correcting')).toBeNull();
    expect(within(ldl).getByText(CHANGED)).toBeTruthy();
  });

  it('US-21 AC5: a lab value typed into an editor while another device corrects it is not saved over the correction', async () => {
    await guest({ weight: 82 });
    await seedOpenLabValues([{ metricName: 'ferritin', value: 45, unit: 'µg/L', recordedAt: `${RIGHT_DAY}T00:00:00.000Z`, source: 'manual' }]);
    const view = render(<HealthTool />);
    const wrap = await shown<HTMLElement>(view.container, '.alr-wrap');
    showTables(view.container);
    fireEvent.click(await within(wrap).findByRole('button', { name: /Vitamins/ }));
    const editor = openEditor(row(wrap.querySelector('.alr-matrix') as HTMLElement, 'Ferritin'));
    fireEvent.change(editor, { target: { value: '50' } });

    const held = (await recordOnDisk()).labValues.find((l) => l.metricName === 'ferritin')!;
    expect(await correctValue(held.id, 60, getShownErase())).toBe('ok'); // another device, meanwhile
    remoteChange();
    await wait(500);
    fireEvent.keyDown(editor, { key: 'Enter' });
    await wait(500);

    const ferritin = (await recordOnDisk()).labValues.filter((l) => l.metricName === 'ferritin');
    expect(active(ferritin).map((l) => l.value)).toEqual([60]);
    expect(ferritin).toHaveLength(2);
    // The cell, not the matrix's live region, which repeats the message a tick later.
    expect(within(row(wrap.querySelector('.alr-matrix') as HTMLElement, 'Ferritin')).getByText(CHANGED)).toBeTruthy();
  });

  it('US-03 AC2: a New value whose day another writer filled after it was typed is an error, never a correction', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    hidePage(); // the phone put the page away: the draft waits on the device
    await wait(1000);
    showPage();
    await addMeasurement('ldl', 3.0, `${localToday()}T00:00:00.000Z`, getShownErase()); // a connector, meanwhile
    remoteChange();
    await waitFor(() => expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).getByText(SAME_SLOT)).toBeTruthy());

    typeInto(draftInput(bloodMatrix(view.container), 'HDL cholesterol'), '1.4');
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('hdl')).toEqual([[1.4, localToday()]]));
    expect((await rowsOf('ldl')).map((m) => [m.value, m.status])).toEqual([[3, 'active']]);
    expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('3.2');

    // Typed again, it still names the empty slot it was typed against: the
    // record refuses it, however often it is typed (round 5).
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.3');
    tapOutside(view.container);
    await wait(1000);
    expect((await rowsOf('ldl')).map((m) => [m.value, m.status])).toEqual([[3, 'active']]);
    expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).getByText(SAME_SLOT)).toBeTruthy();

    // Emptied, then typed with 3.0 on screen: the user's correction of it.
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.3');
    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.3, localToday()]]));
  });

  // Codex R2 (2026-09-24, round 4), and round 5: a blood pressure is one
  // reading. A column holding half of one shows that half, so no pair is
  // typed over a value the user cannot see. A pair typed into the column's
  // empty cell before the half arrived leaves the screen with the cell, and
  // is never written.
  it.each([
    ['its systolic, after both halves', 'systolic_bp', 130, ['Systolic', 'Diastolic'], '130/—'],
    ['its diastolic, after both halves', 'diastolic_bp', 85, ['Systolic', 'Diastolic'], '—/85'],
    ['its diastolic, between the two halves', 'diastolic_bp', 85, ['Systolic'], '—/85'],
  ])('US-03 AC2: a BP typed into an empty column cell, %s filled for that day elsewhere: the column shows that half, and leaving writes nothing', async (_when, metric, value, typed, half) => {
    const view = await returningGuest(); // 1 Sep holds a weight; its BP cell is empty
    showTables(view.container); // the saved days are drawn once the table shows (US-62 AC57)
    const bp = () => row(vitalsMatrix(view.container), 'Blood pressure');
    for (const which of typed) {
      typeInto(bp().querySelector(`.bt-cell-backfill input[aria-label="${which} blood pressure"]`) as HTMLInputElement, which === 'Systolic' ? '120' : '80');
    }
    hidePage(); // the phone put the page away: the draft waits on the device
    await wait(300);
    showPage();
    await placeHalfAlone(metric, value, '2026-09-01T00:00:00.000Z'); // an older app on another device, meanwhile (US-02 AC16: today's writers save both)
    remoteChange();
    await waitFor(() => expect(within(bp()).getByText(half)).toBeTruthy());
    expect(bp().querySelector('.bt-cell-backfill input')).toBeNull();

    leaveVitals(view.container);
    await wait(1000);
    expect(await rowsOf(metric)).toMatchObject([{ value, status: 'active' }]);
    expect(await rowsOf(metric === 'systolic_bp' ? 'diastolic_bp' : 'systolic_bp')).toEqual([]);
  });

  // Codex R1 (2026-09-24, round 5): the checks above read the record as the
  // page shows it, and the page can be behind the store: a remote change is
  // held back while the profile is being edited. Every write names the row
  // it expects to replace, and the store's own rows decide, as it lands.
  it('US-03 AC2: a New value whose empty slot another writer filled while the page could not show it is refused as it is written', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    const ldl = () => draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    typeInto(ldl(), '3.2');
    editHeight(view.container);
    await addMeasurement('ldl', 3.0, `${localToday()}T00:00:00.000Z`, getShownErase()); // a connector, meanwhile
    remoteChange();
    expect(row(bloodMatrix(view.container), 'LDL cholesterol').querySelector('.bt-cell-clickable')).toBeNull(); // not on the page

    fireEvent.keyDown(ldl(), { key: 'Enter' });
    await wait(1000);
    expect((await rowsOf('ldl')).map((m) => [m.value, m.status])).toEqual([[3, 'active']]);
    expect(ldl().value).toBe('3.2');
    expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).getByText(SAME_SLOT)).toBeTruthy();
    expect(ldlTile(view.container)).toBe('3.0 mmol/L');
  });

  it('US-03 AC2: a value emptied and typed again while the page shows an older record names the row the page shows, and is refused', async () => {
    const view = await ldlOnRecord(3.0, `${localToday()}T00:00:00.000Z`);
    const ldl = () => draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    typeInto(ldl(), '3.2');
    editHeight(view.container);
    const [shownRow] = (await loadAllHistory()).filter((m) => m.metricType === 'ldl');
    expect(await correctValue(shownRow.id, 2.8, getShownErase())).toBe('ok'); // a connector, meanwhile
    remoteChange();
    typeInto(ldl(), '');
    typeInto(ldl(), '3.4'); // the page still shows 3.0

    fireEvent.keyDown(ldl(), { key: 'Enter' });
    await wait(1000);
    expect(await activeOn('ldl')).toEqual([[2.8, localToday()]]);
    expect(ldl().value).toBe('3.4');
  });

  // What this pins is the page held back by a profile edit (US-03 AC2), so the other writer saves a whole reading,
  // as every writer does since US-02 AC16: a half alone cannot reach this copy while its own save waits, only by the
  // merge of that save. The half alone arriving while a pair is typed is the it.each above.
  it('US-03 AC2: a blood pressure another writer filled while the page could not show it is refused as a pair', async () => {
    const view = await returningGuest();
    const bp = () => row(vitalsMatrix(view.container), 'Blood pressure');
    typeInto(bpHalf(vitalsMatrix(view.container), 'Systolic'), '120');
    typeInto(bpHalf(vitalsMatrix(view.container), 'Diastolic'), '80');
    editHeight(view.container);
    await addPressure(130, 85, `${localToday()}T00:00:00.000Z`); // a connector, meanwhile
    remoteChange();

    leaveVitals(view.container);
    await wait(1000);
    expect(await rowsOf('systolic_bp')).toMatchObject([{ value: 130, status: 'active' }]);
    expect(await rowsOf('diastolic_bp')).toMatchObject([{ value: 85, status: 'active' }]);
    expect(within(bp()).getByText(SAME_SLOT)).toBeTruthy();
  });

  // Round 5: a saved column holding one half of a blood pressure showed an
  // empty pair to type into, and the half already there was corrected unseen.
  it('US-03 AC2: a saved column holding half a blood pressure shows that half, and offers nothing to type over it', async () => {
    await guest({ weight: 82 });
    await placeHalfAlone('systolic_bp', 130, '2026-09-01', true); // alone, as a record from before US-02 AC16 holds one
    const view = await secondVisit();
    showTables(view.container); // the saved days are drawn once the table shows (US-62 AC57)
    const bp = row(vitalsMatrix(view.container), 'Blood pressure');
    expect(within(bp).getByText('130/—')).toBeTruthy();
    expect(bp.querySelector('.bt-cell-backfill input')).toBeNull();
  });
});

// Review of 2026-09-24, round 3: the draft column kept the day it was first
// shown, so a value typed the next morning into an untouched New column
// landed on yesterday; and a date cleared in the picker was written as "".
describe('US-03 AC1: the New column\'s day', () => {
  it('an unpicked New column is today on every load, though other values waited overnight in both matrices', async () => {
    await guest({ weight: 82 });
    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // a saved column with an empty LDL cell
    const first = await secondVisit(); // 1 Sep holds a weight; its waist cell is empty
    typeInto(backfillInput(vitalsMatrix(first.container), 'Waist'), '91');
    typeInto(backfillInput(bloodMatrix(first.container), 'LDL cholesterol'), '3.1');
    hidePage(); // put away for the night: both drafts wait on the device
    await wait(500);
    showPage();
    first.unmount();

    vi.setSystemTime(Date.now() + DAY_MS); // the next morning
    const nextDay = localDay(new Date());
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-vitals-card');
    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '81');
    typeInto(draftInput(bloodMatrix(view.container), 'Triglycerides'), '1.1');
    tapOutside(view.container);

    await waitFor(async () => expect(await activeOn('triglycerides')).toEqual([[1.1, nextDay]]));
    expect(await activeOn('weight')).toEqual([[81, nextDay], [82, '2026-09-01']]);
    expect(await activeOn('waist')).toEqual([[91, '2026-09-01']]);
    expect(await activeOn('ldl')).toEqual([[3.1, RIGHT_DAY]]);
  });

  it('a date cleared in the picker (iOS Reset) is never taken: the column keeps its day', async () => {
    await guest({ weight: 82 });
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    pickDraftDate(bloodMatrix(view.container), RIGHT_DAY);
    pickDraftDate(bloodMatrix(view.container), '');
    const dateInput = bloodMatrix(view.container).querySelector('.bt-cell-draft-date input') as HTMLInputElement;
    expect(dateInput.value).toBe(RIGHT_DAY);

    tapOutside(view.container);
    await waitFor(async () => expect(await activeOn('ldl')).toEqual([[3.2, RIGHT_DAY]]));
    expect((await rowsOf('ldl')).every((m) => m.recordedAt.startsWith(RIGHT_DAY))).toBe(true);
  });
});

// Review of 2026-09-24, round 3: a commit that partly landed kept every cell,
// the saved ones too, and the next leave wrote a saved value again over the
// user's correction of it.
describe('US-03 AC4: a commit that partly lands', () => {
  it('keeps only the refused cell, with its reason; what landed leaves the draft and the form', async () => {
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.0, `${localToday()}T00:00:00.000Z`, getShownErase());
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '2.5'); // corrects the 3.0 the page shows
    typeInto(draftInput(bloodMatrix(view.container), 'HDL cholesterol'), '1.4');
    // The record refuses the LDL correction and takes the HDL. The refusal
    // used to be provoked by typing an LDL of 500 mg/dL, which the cell took
    // and the record's range did not; US-05 AC2b closed that gap, so the cell
    // now refuses 500 itself, before any save, and no typed value reaches the
    // record's range check. So the LDL correction reaches the real store with
    // 12.93 mmol/L, the 500 mg/dL it used to carry: the refusal is the
    // record's own, and what HealthTool does with it is real.
    const [ldlRow] = active(await rowsOf('ldl'));
    const correct = RoadmapStore.prototype.correctValue;
    const correcting = vi.spyOn(RoadmapStore.prototype, 'correctValue').mockImplementation(function (this: RoadmapStore, id, newValue, erase) {
      return correct.call(this, id, id === ldlRow.id ? 12.93 : newValue, erase);
    });
    tapOutside(view.container);

    await waitFor(async () => expect(await activeOn('hdl')).toEqual([[1.4, localToday()]]));
    await waitFor(() => expect(draftInput(bloodMatrix(view.container), 'HDL cholesterol').value).toBe(''));
    expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('2.5');
    expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).getByText(SAVE_ERRORS.invalid)).toBeTruthy();
    expect(await activeOn('ldl')).toEqual([[3, localToday()]]);
    // The page sent the typed correction; only the store's input was changed.
    expect(correcting.mock.calls.some(([id, value]) => id === ldlRow.id && value === 2.5)).toBe(true);

    // The saved HDL, corrected, stays corrected through the next leave.
    const editor = openEditor(row(bloodMatrix(view.container), 'HDL cholesterol'));
    fireEvent.change(editor, { target: { value: '1.2' } });
    fireEvent.keyDown(editor, { key: 'Enter' });
    await waitFor(async () => expect(await activeOn('hdl')).toEqual([[1.2, localToday()]]));
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), ''); // the user settles the refused LDL
    tapOutside(view.container);
    await wait(1000);
    expect(await activeOn('hdl')).toEqual([[1.2, localToday()]]);
    expect(chat.context?.hdlC).toBe(1.2);
  });
});

// Review of 2026-09-24, round 3: every valid draft value stood in for the
// record in the plan and the chat, one that clashed with another cell or
// was older than the record's own latest value too.
describe('US-03: what the plan and the chat read of a draft', () => {
  // Round 5 (a test the batch lacked), amended by US-62 AC13: the weight that
  // finished the onboarding, taken back, no longer takes the blood tests
  // away. The form stays open on this record while an answer is retyped, and
  // the draft stays, unsaved, driving nothing (US-03 AC6).
  it('a draft value leaves the plan to the record while its matrix shows; the weight taken back leaves the matrix, and the draft, in place', async () => {
    await guest(); // the onboarding's last answer missing: the weight
    const view = render(<HealthTool />);
    const weight = await shown<HTMLInputElement>(view.container, '#weightKg');
    typeInto(weight, '82'); // the blood tests appear
    const ldl = await waitFor(() => draftInput(bloodMatrix(view.container), 'LDL cholesterol'));
    fireEvent.change(ldl, { target: { value: '2.0' } }); // typed with the focus still in the weight
    await wait(200);
    expect(ldlTile(view.container)).toBeUndefined();
    expect(chat.context?.ldlC).toBeUndefined();

    fireEvent.change(weight, { target: { value: '' } }); // the weight taken back
    expect(view.container.querySelector('#weightKg')).toBe(weight); // the field was never moved
    expect(view.container.querySelector('.bt-timeline-title')).toBeTruthy();
    expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('2.0');
    expect(ldlTile(view.container)).toBeUndefined();
    expect(chat.context?.ldlC).toBeUndefined();

    const cell = draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    press(cell);
    fireEvent.keyDown(cell, { key: 'Enter' }); // the person confirms it: now it drives the chat
    await waitFor(() => expect(chat.context?.ldlC).toBe(2));
  });

  // Round 5 (scoped back from round 4): what an earlier load of the page left
  // on the device drives nothing. Since Brad's rule of 2026-11-13 nor does a
  // value typed into it here, until it is saved. A phone turned builds the
  // form again on the same page, and the draft stays on screen.
  it('a blood-test draft restored as the page loads, and typed into, leaves the plan, the chat and the PDF to the record; a phone turned keeps the draft on screen', async () => {
    const turnPhone = rotatablePhone();
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.9, '2026-09-10', getShownErase());
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, JSON.stringify({ draft: { values: { ldl: '2.0' } }, backfills: {} })); // left by an earlier load
    const view = render(<HealthTool />);
    await waitFor(() => expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('2.0'));
    await wait(200);
    expect(ldlTile(view.container)).toBe('3.9 mmol/L');
    expect(chat.context?.ldlC).toBe(3.9);
    expect(await printedReading(view, 'LDL cholesterol')).toBe('3.9 mmol/L');

    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '2.1');
    await wait(200);
    expect(ldlTile(view.container)).toBe('3.9 mmol/L');
    await turnPhone(); // portrait
    await turnPhone(); // landscape again
    await shown(view.container, '.bt-timeline-title');
    expect(draftInput(bloodMatrix(view.container), 'LDL cholesterol').value).toBe('2.1');
    expect(ldlTile(view.container)).toBe('3.9 mmol/L');
    expect(chat.context?.ldlC).toBe(3.9);

    const cell = draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    press(cell);
    fireEvent.keyDown(cell, { key: 'Enter' }); // the person confirms it: now it drives the plan and the chat
    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    expect(chat.context?.ldlC).toBe(2.1);
  });

  it('a vitals draft restored as the page loads, and typed into, leaves the plan and the chat to the record', async () => {
    await guest({ weight: 82 });
    const first = render(<HealthTool />);
    await shown(first.container, '.bt-timeline-title');
    first.unmount();
    localStorage.setItem(VITALS_DRAFT_KEY, JSON.stringify({ draft: { values: { weight: '84' } }, backfills: {} })); // left by an earlier load
    const view = render(<HealthTool />);
    await waitFor(() => expect(draftInput(vitalsMatrix(view.container), 'Weight').value).toBe('84'));
    await wait(200);
    expect(chat.context?.weightKg).toBe(82);

    typeInto(draftInput(vitalsMatrix(view.container), 'Weight'), '84.5');
    await wait(200);
    expect(chat.context?.weightKg).toBe(82);

    leaveVitals(view.container); // the grid saves: now it drives the chat
    await waitFor(() => expect(chat.context?.weightKg).toBe(84.5));
  });

  // Brad, 2026-09-25: a draft typed on this page is still on screen after the
  // page reads the record again. Since 2026-11-13 it drives nothing until
  // saved (US-03 AC6), and an upload's start saves it (US-03 AC5).
  it('US-03 AC6: across a remote change, a draft typed on this page stays on screen, and the plan and the chat read the record', async () => {
    const view = await ldlOnRecord(4.0, RIGHT_DAY);
    const ldl = () => draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    typeInto(ldl(), '3');
    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // another writer's value, for another test
    remoteChange();
    await waitFor(() => expect(chat.context?.hdlC).toBe(1.4)); // the page has read the record again
    expect(ldl().value).toBe('3');
    expect(ldlTile(view.container)).toBe('4.0 mmol/L');
    expect(chat.context?.ldlC).toBe(4);

    press(ldl());
    fireEvent.keyDown(ldl(), { key: 'Enter' }); // the person confirms it: now it drives the plan and the chat
    await waitFor(() => expect(ldlTile(view.container)).toBe('3.0 mmol/L'));
    expect(chat.context?.ldlC).toBe(3);
  });

  it('US-03 AC6: a draft typed on this page drives the plan and the chat once an upload\'s start saves it', async () => {
    const view = await ldlOnRecord(4.0, RIGHT_DAY);
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3');
    await wait(50);
    expect(ldlTile(view.container)).toBe('4.0 mmol/L');

    await uploadStarts();
    expect(await activeOn('ldl')).toEqual([[3, localToday()], [4, RIGHT_DAY]]);
    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // what the upload saved
    await uploadEnds();
    await waitFor(() => expect(chat.context?.hdlC).toBe(1.4));
    expect(ldlTile(view.container)).toBe('3.0 mmol/L');
    expect(chat.context?.ldlC).toBe(3);
  });

  // Round 7 (a matrix built again after an upload, a phone turned). Since
  // 2026-11-13 a draft drives nothing until saved (US-03 AC6): a vitals
  // draft typed while an upload runs stays on screen through the upload's
  // re-read and a phone turned, and the next upload's start saves it.
  it('US-03 AC6: a vitals draft typed while an upload runs stays on screen across its re-read and a phone turned, driving nothing; the next upload saves it', async () => {
    const turnPhone = rotatablePhone(); // the whole form is built again
    const view = await returningGuest(); // 82 kg on 1 Sep
    await uploadStarts(); // the draft is typed while the upload runs
    const weight = () => draftInput(vitalsMatrix(view.container), 'Weight');
    typeInto(weight(), '84');

    await addMeasurement('hdl', 1.4, RIGHT_DAY, getShownErase()); // what the upload saved
    await uploadEnds();
    await waitFor(() => expect(chat.context?.hdlC).toBe(1.4));
    expect(chat.context?.weightKg).toBe(82);
    await turnPhone(); // portrait
    await shown(view.container, '.bt-vitals-card');
    await turnPhone(); // landscape again
    await shown(view.container, '.bt-vitals-card');
    expect(weight().value).toBe('84');
    expect(chat.context?.weightKg).toBe(82);

    await uploadStarts();
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01'], [84, localToday()]]);
    await waitFor(() => expect(chat.context?.weightKg).toBe(84));
  });
});

// The erase clears the drafts, on the device and on screen (US-11 AC6).
describe('US-11: an erase made here', () => {
  // US-16 AC2a, Codex final R1: the matrices save through their own path,
  // not the form's change handlers. While this tab's erase writes, the store
  // already holds the erased copy, and a cell committed then would land in it.
  it('a vitals cell committed while the erase is writing reaches nothing', async () => {
    class HeldWrite extends MemoryAdapter {
      gate: Promise<void> | null = null;
      reached!: Promise<void>;
      private entered: () => void = () => {};
      hold() {
        let release!: () => void;
        this.gate = new Promise<void>((r) => { release = r; });
        this.reached = new Promise<void>((r) => { this.entered = r; });
        return release;
      }
      async write(...args: Parameters<MemoryAdapter['write']>) {
        if (this.gate && args[0] === ROADMAP_FILE_NAME && ((args[1] as RoadmapFile).meta?.eraseEpoch ?? 0) > 0) {
          this.entered();
          await this.gate;
        }
        return super.write(...args);
      }
    }
    const cloud = new MemoryCloud();
    const adapter = new HeldWrite(cloud);
    localStorage.setItem(BACKEND_KEY, 'memory'); // a cloud page runs with its backend remembered
    await initRoadmapStore(adapter);
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 82, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = await secondVisit();
    const release = adapter.hold();
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    fireEvent.click(deleteButton());
    await adapter.reached;
    typeInto(draftInput(vitalsMatrix(view.container), 'Waist'), '90');
    leaveVitals(view.container); // the matrix commits as you leave it
    await wait(1500);
    release();
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    await wait(1500);
    const stored = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
    expect(stored.meta.eraseEpoch).toBe(1);
    expect(stored.measurements.filter((m) => m.metricType === 'waist')).toEqual([]);
  });

  it('clears the drafts: the plan and the chat read neither, and no draft is left on the device', async () => {
    const view = await returningGuest(); // 82 kg on 1 Sep
    typeWithoutTap(draftInput(vitalsMatrix(view.container), 'Weight'), '84');
    typeWithoutTap(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3');
    await waitFor(() => expect([localStorage.getItem(VITALS_DRAFT_KEY), localStorage.getItem(BT_TIMELINE_DRAFT_KEY)]).not.toContain(null));
    expect([chat.context?.weightKg, chat.context?.ldlC]).toEqual([82, undefined]); // unsaved: the drafts drive nothing (US-03 AC6)
    expect(ldlTile(view.container)).toBeUndefined();

    vi.spyOn(window, 'alert').mockImplementation(() => {});
    fireEvent.click(deleteButton());
    await waitFor(() => expect(window.alert).toHaveBeenCalled());
    await wait(50);
    expect([chat.context?.weightKg, chat.context?.ldlC]).toEqual([undefined, undefined]);
    expect(ldlTile(view.container)).toBeUndefined();
    expect([localStorage.getItem(VITALS_DRAFT_KEY), localStorage.getItem(BT_TIMELINE_DRAFT_KEY)]).toEqual([null, null]);
  });

  // US-17 AC1b: the reminder cancel succeeds, the erase goes ahead, and the
  // alert is the normal one.
  it('the reminder cancel succeeds: the alert says the record is deleted', async () => {
    await returningGuest();
    setPreEraseHook(async () => null);
    try {
      vi.spyOn(window, 'alert').mockImplementation(() => {});
      fireEvent.click(deleteButton());
      await waitFor(() => expect(window.alert).toHaveBeenCalledWith(eraseDone('erased')));
      expect(await loadAllHistory()).toEqual([]);
    } finally {
      setPreEraseHook(async () => null);
    }
  });
});

// Review of 2026-09-24, round 3: a draft typed here outlived an erase made on
// another device, and was committed into the new record when the user
// started again.
describe('US-11: an erase made on another device', () => {
  it('clears this device\'s drafts when the page takes it in; starting again brings nothing back', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    localStorage.setItem(BACKEND_KEY, 'memory'); // a cloud page runs with its backend remembered: it owns the off-file clear
    await initRoadmapStore(adapter);
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 82, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    hidePage(); // put away: the draft waits on the device
    await wait(500);
    showPage();

    // Another device erases everything. jsdom has one localStorage for both
    // devices: this device's draft is put back where it was.
    const kept = localStorage.getItem(BT_TIMELINE_DRAFT_KEY)!;
    expect(kept).toContain('3.2');
    await (await RoadmapStore.create(new MemoryAdapter(cloud))).deleteAllData();
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, kept);
    await wait(6000);
    act(() => { window.dispatchEvent(new Event('focus')); }); // this page comes back, and re-reads
    await waitFor(() => expect(view.container.querySelector('.bt-timeline-title')).toBeNull());
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBeNull();

    // The user starts again here, and the page loads again.
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 80, localToday(), getShownErase());
    view.unmount();
    const again = render(<HealthTool />);
    await shown(again.container, '.bt-timeline-title');
    expect(draftInput(bloodMatrix(again.container), 'LDL cholesterol').value).toBe('');
  });

  // Codex R1 (2026-09-24, round 4): the other device erased and started
  // again before this page re-read, so the matrix stayed on screen. It kept
  // the draft in its own state, wrote it back on the next keystroke and
  // committed it into the new record on the next leave.
  it('clears a draft still on screen: no keystroke brings it back, and leaving commits nothing', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    localStorage.setItem(BACKEND_KEY, 'memory'); // a cloud page runs with its backend remembered: it owns the off-file clear
    await initRoadmapStore(adapter);
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 82, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');
    typeInto(draftInput(bloodMatrix(view.container), 'LDL cholesterol'), '3.2');
    hidePage(); // put away: the draft waits on the device
    await wait(500);
    showPage();

    // Another device erases everything and starts again: sex, height, weight.
    const kept = localStorage.getItem(BT_TIMELINE_DRAFT_KEY)!;
    const other = await RoadmapStore.create(new MemoryAdapter(cloud));
    await other.deleteAllData();
    localStorage.setItem(BT_TIMELINE_DRAFT_KEY, kept); // one localStorage for both devices
    other.saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, other.shownErase);
    other.addMeasurement('weight', 80, `${localToday()}T00:00:00.000Z`, other.shownErase);
    await other.flush();
    await wait(6000);
    act(() => { window.dispatchEvent(new Event('focus')); }); // this page comes back, and re-reads

    const ldl = () => draftInput(bloodMatrix(view.container), 'LDL cholesterol');
    await waitFor(() => expect(ldl().value).toBe(''));
    expect(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)).toBeNull();
    const inCloud = async (metric: string) => {
      await act(async () => { await flushRoadmapStore(); });
      const file = JSON.parse(cloud.files.get(ROADMAP_FILE_NAME)!.json) as RoadmapFile;
      return active(toOldShape(file).measurements.filter((m) => m.metricType === metric)).map((m) => m.value);
    };
    tapOutside(view.container); // leaving
    await wait(1000);
    expect(await inCloud('ldl')).toEqual([]);

    typeInto(draftInput(bloodMatrix(view.container), 'HDL cholesterol'), '1.4'); // a keystroke
    await wait(50);
    expect(ldl().value).toBe('');
    // The erase timestamp can also contain "3.2".
    expect(JSON.parse(localStorage.getItem(BT_TIMELINE_DRAFT_KEY)!).value.draft.values).toEqual({ hdl: '1.4' });
    tapOutside(view.container);
    await waitFor(async () => expect(await inCloud('hdl')).toEqual([1.4]));
    expect(await inCloud('ldl')).toEqual([]);
    expect(await inCloud('weight')).toEqual([80]);
    expect(chat.context?.ldlC).toBeUndefined();
  });
});

describe('US-34 AC6: another tab of this browser saves', () => {
  it('the page shows it with no reload, counts it once, and saves nothing of its own', async () => {
    const view = await ldlOnRecord(3.9, '2026-08-01');
    await act(async () => { await flushRoadmapStore(); });
    const rev = parseInt(localStorage.getItem('health_roadmap_file_v2_rev')!, 10);

    const otherTab = await RoadmapStore.create(new LocalStorageAdapter());
    otherTab.addMeasurement('ldl', 2.1, '2026-09-01T00:00:00.000Z', otherTab.shownErase);
    await otherTab.flush();
    // The browser tells this tab: jsdom fires no storage event at the window
    // that wrote, and both tabs share this one.
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'health_roadmap_file_v2' })); });

    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    // Counted as another tab's, apart from another device's or an assistant's.
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'remote_change_applied'))
      .toEqual([['remote_change_applied', { backend: 'local' }]]);
    await wait(2_000);
    expect(parseInt(localStorage.getItem('health_roadmap_file_v2_rev')!, 10)).toBe(rev + 1); // the other tab's save alone
  });

  it('a change from another device, on a cloud, counts as the cloud\'s', async () => {
    const cloud = new MemoryCloud();
    const adapter = new MemoryAdapter(cloud);
    await initRoadmapStore(adapter);
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 82, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await shown(view.container, '.bt-timeline-title');

    const other = await RoadmapStore.create(new MemoryAdapter(cloud));
    other.addMeasurement('ldl', 2.1, '2026-09-01T00:00:00.000Z', other.shownErase);
    await other.flush();
    await wait(6000);
    act(() => { window.dispatchEvent(new Event('focus')); }); // this page comes back, and re-reads

    await waitFor(() => expect(ldlTile(view.container)).toBe('2.1 mmol/L'));
    expect(vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'remote_change_applied'))
      .toEqual([['remote_change_applied', { backend: 'cloud' }]]);
  });
});

// Codex (2026-09-28, blocking): the matrices showed a value graded against
// its "<X" line, while the draft router asked "changes nothing" of the plain
// rounding. A saved LDL of 1.40 mmol/L read 55 mg/dL, and 55 typed for that
// day wrote a correction nobody meant; a saved 1.3964 read 1.39 mmol/L, and
// 1.4 typed for that day was dropped. Each value here was entered in one unit
// and is viewed in the other, just below or just above its line.
describe('US-03 AC3, US-04 AC1, US-07 AC5: the number a matrix shows, typed again beside its line', () => {
  const cases = [
    ['LDL just below its line, entered in mg/dL, viewed in mmol/L', 'ldl', 'LDL cholesterol', toCanonicalValue('ldl', 54, 'conventional'), 'si'],
    ['LDL at its line, entered in mmol/L, viewed in mg/dL', 'ldl', 'LDL cholesterol', 1.4, 'conventional'],
    ['ApoB just below its line, entered in g/L, viewed in mg/dL', 'apob', 'ApoB', 0.498, 'conventional'],
    ['ApoB just above its line, entered in g/L, viewed in mg/dL', 'apob', 'ApoB', 0.503, 'conventional'],
    ['a waist just below its line at 178 cm tall, entered in cm, viewed in inches', 'waist', 'Waist', 88.1, 'conventional'],
    ['a waist just above its line at 178 cm tall, entered in inches, viewed in cm', 'waist', 'Waist', toCanonicalValue('waist', 34.7, 'conventional'), 'si'],
  ] as const;

  /** The guest's one saved value on RIGHT_DAY, its matrix in the unit to view. */
  async function savedBesideItsLine(metric: string, label: string, value: number, unit: 'si' | 'conventional') {
    await guest({ weight: 82 });
    await addMeasurement(metric, value, RIGHT_DAY, getShownErase());
    const view = await secondVisit();
    showTables(view.container); // the saved days are drawn once the table shows (US-62 AC57)
    const matrix = () => (metric === 'waist' ? vitalsMatrix : bloodMatrix)(view.container);
    if (unit === 'conventional') { toggleChip(matrix(), label); await wait(50); }
    const shownNow = () => row(matrix(), label).querySelector('.bt-cell-clickable .bt-value-num')!.textContent!;
    const shownNumber = shownNow();
    /** Type into the New column, dated the saved value's day, and leave the matrix. */
    const typeForThatDay = async (typed: string) => {
      pickDraftDate(matrix(), RIGHT_DAY);
      typeInto(draftInput(matrix(), label), typed);
      if (metric === 'waist') leaveVitals(view.container); else tapOutside(view.container);
      await wait(1000);
    };
    /** Open the saved value's editor, type, and press Enter. */
    const typeInEditor = async (typed: string) => {
      const shown = shownNow();
      const editor = openEditor(row(matrix(), label));
      expect(editor.value).toBe(shown); // the editor opens on the number shown
      fireEvent.change(editor, { target: { value: typed } });
      fireEvent.keyDown(editor, { key: 'Enter' });
      await wait(1000);
    };
    /** The number shown now, one display step up. */
    const stepUp = () => {
      const shown = shownNow();
      const dp = (shown.split('.')[1] ?? '').length;
      return (Number(shown) + 1 / 10 ** dp).toFixed(dp);
    };
    return { shownNumber, typeForThatDay, typeInEditor, stepUp };
  }

  it.each(cases)('%s: re-entered in the New column for its day, or in its editor, writes nothing', async (_, metric, label, value, unit) => {
    const { shownNumber, typeForThatDay, typeInEditor } = await savedBesideItsLine(metric, label, value, unit);
    await typeForThatDay(shownNumber);
    expect(await rowsOf(metric)).toEqual([expect.objectContaining({ value, status: 'active' })]);
    await typeInEditor(shownNumber);
    expect(await rowsOf(metric)).toEqual([expect.objectContaining({ value, status: 'active' })]);
  });

  it.each(cases)('%s: a different number, in the New column for its day or in its editor, is a correction, exactly', async (_, metric, label, value, unit) => {
    const { typeForThatDay, typeInEditor, stepUp } = await savedBesideItsLine(metric, label, value, unit);
    const next = stepUp();
    await typeForThatDay(next);
    await waitFor(async () => expect(await activeOn(metric)).toEqual([[toCanonicalValue(metric as 'ldl', Number(next), unit), RIGHT_DAY]]));

    const after = stepUp(); // over the corrected value
    await typeInEditor(after);
    await waitFor(async () => expect(await activeOn(metric)).toEqual([[toCanonicalValue(metric as 'ldl', Number(after), unit), RIGHT_DAY]]));
    expect((await rowsOf(metric)).map((m) => m.status).sort()).toEqual(['active', 'entered-in-error', 'entered-in-error']);
  });
});

// US-05 AC3: a US user typed her lab's "Lp(a) 156" (mg/dL) into the field
// while it was labelled mg/L, and it was stored as 37.44 nmol/L, Normal. The
// page asks; her answer is a correction, through the click-to-correct path.
describe('US-05 AC3: the Lp(a) check, over the real record', () => {
  it('"My report says 156 mg/dL" corrects 37.44 to 390 (the old row entered-in-error, the new one naming it), and the question is gone', async () => {
    localStorage.setItem('health_roadmap_unit_system', 'conventional');
    vi.setSystemTime(new Date('2026-09-20T04:00:00.000Z')); // typed into the mislabelled field
    await guest({ weight: 82 });
    await addMeasurement('lpa', 37.44, '2026-09-18T00:00:00.000Z', getShownErase());
    vi.setSystemTime(new Date('2026-10-14T00:00:00.000Z')); // the fixed page
    const view = render(<HealthTool />);
    const notice = await shown(view.container, '.lpa-check');
    showTables(view.container);
    fireEvent.click(within(notice).getByRole('button', { name: 'My report says 156 mg/dL (saves 390 nmol/L)' }));

    await waitFor(() => expect(view.container.querySelector('.lpa-check')).toBeNull());
    const rows = await rowsOf('lpa');
    const old = rows.find((m) => m.value === 37.44)!;
    expect(old.status).toBe('entered-in-error');
    expect(active(rows)).toEqual([expect.objectContaining({ value: 390, correctsId: old.id, source: 'manual_correction' })]);
    expect(trackProductEvent).toHaveBeenCalledWith('lpa_check_answered', { answer: 'mg/dL' });
  });
});

// US-04 AC1 / US-05 AC2: a typed correction is saved only in the unit shown
// when it was typed. A press held on the page's Units pill, outside every
// matrix, ran the click-away save in the old unit before its click switched
// the units (2026-10-13). Then the release wait's one-second cap did the same
// for a press held 1.2 s (adversary R1): the press decides now.
describe('US-04 AC1 / US-05 AC2: the Units pill held while a value is being corrected', () => {
  const UNIT_FIRST = 'Not saved: choose the unit first, then type the value.';
  // The pill sits in Settings since US-62 AC24, opened by a click that moves no focus; the
  // cell's editor stays open under it, as it does under the onboarding's Starting Info pill.
  const pill = (view: RenderResult) => { openSettings(view.container); return view.getByRole('button', { name: /Switch units/ }); };

  it('85 typed in kg, the pill held 200 ms: nothing written, and the cell says to choose the unit first', async () => {
    const view = await returningGuest();
    const editor = openEditor(row(vitalsMatrix(view.container), 'Weight'));
    fireEvent.change(editor, { target: { value: '85' } });
    pressMouse(pill(view));
    await wait(200);
    releaseMouse(pill(view));
    await wait(1000);
    expect(view.getByRole('button', { name: 'Switch units. Current: US' })).toBeTruthy();
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01']]);
    expect(within(row(vitalsMatrix(view.container), 'Weight')).getByText(UNIT_FIRST)).toBeTruthy();
  });

  it('85 typed in kg, the pill held 1200 ms in Safari: nothing written, and the cell says to choose the unit first', async () => {
    const view = await returningGuest();
    const editor = openEditor(row(vitalsMatrix(view.container), 'Weight'));
    fireEvent.change(editor, { target: { value: '85' } });
    pressWithoutFocus(pill(view));
    await wait(1200);
    releaseMouse(pill(view));
    await wait(300);
    expect(view.getByRole('button', { name: 'Switch units. Current: US' })).toBeTruthy();
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01']]);
    expect(within(row(vitalsMatrix(view.container), 'Weight')).getByText(UNIT_FIRST)).toBeTruthy();
  });

  it('the Height cm pill switches the same units: 85 typed in kg, the cm pill held 1200 ms in Safari writes nothing', async () => {
    const view = await returningGuest();
    const editor = openEditor(row(vitalsMatrix(view.container), 'Weight'));
    fireEvent.change(editor, { target: { value: '85' } });
    openAboutYou(view.container);
    const cm = () => view.container.querySelector('label[for="heightCm"] .unit-toggle-pill, label[for="heightFeet"] .unit-toggle-pill') as HTMLElement;
    pressWithoutFocus(cm());
    await wait(1200);
    releaseMouse(cm());
    await wait(300);
    expect(view.getByRole('button', { name: 'Switch units. Current: US' })).toBeTruthy();
    expect(await activeOn('weight')).toEqual([[82, '2026-09-01']]);
    expect(within(row(vitalsMatrix(view.container), 'Weight')).getByText(UNIT_FIRST)).toBeTruthy();
  });

  it('3.5 typed over a blood test\'s LDL in mmol/L, the pill held 1200 ms in Safari: nothing written, and the cell says to choose the unit first', async () => {
    await guest({ weight: 82 });
    await addMeasurement('ldl', 3.2, '2026-08-15', getShownErase());
    const view = await secondVisit();
    const editor = openEditor(row(bloodMatrix(view.container), 'LDL cholesterol'), 'last');
    fireEvent.change(editor, { target: { value: '3.5' } });
    pressWithoutFocus(pill(view));
    await wait(1200);
    releaseMouse(pill(view));
    await wait(300);
    expect(view.getByRole('button', { name: 'Switch units. Current: US' })).toBeTruthy();
    expect(await activeOn('ldl')).toEqual([[3.2, '2026-08-15']]);
    expect(within(row(bloodMatrix(view.container), 'LDL cholesterol')).getByText(UNIT_FIRST)).toBeTruthy();
  });
});
