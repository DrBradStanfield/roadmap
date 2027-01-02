// @vitest-environment jsdom
import { changeDose, recordButton, openRecordSheet } from '../testing/record-sheet';
/**
 * Pins of today's record-read path in HealthTool, written before it moves into
 * a hook: the chat mirror kept in step by a
 * lab row added by hand and by another writer's change, and a change held
 * behind an unsaved profile edit when a write is refused (US-07 AC7, US-15
 * AC10, US-34 AC4). Each test reads what the person sees, the chat mirror or
 * what analytics is sent, never HealthTool's state.
 *
 * As HealthTool.onboarding-pins.test.tsx: the whole widget over a real
 * RoadmapStore on localStorage, `trackProductEvent`'s calls recorded, the
 * profile save made to refuse once when asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, waitFor, within, type RenderResult } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { localDay, rowRootIds } from '@roadmap/health-core/merge';
import { migrateFile } from '@roadmap/health-core/migrate';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { toOldShape } from '@roadmap/health-core/blood-tests';
import { toCanonicalValue } from '@roadmap/health-core/units';
import { formatDisplayValue } from '@roadmap/health-core/units-display';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, initRoadmapStore, loadLatestMeasurements, saveChangedMeasurements, saveMedication, saveScreening, getShownErase } from '../lib/roadmap-data';
import { BT_TIMELINE_DRAFT_KEY, draftKeys, MIRROR_CHANGED_EVENT, VITALS_DRAFT_KEY, loadFromLocalStorage, loadGuestInputs } from '../lib/storage';
import { parseProposedEdit } from '@roadmap/health-core/chat-edits';
import type { ChatEditTarget } from '../hooks/useChatState';
import { openAboutYou, showTables, trackLiveRefresh, stopLiveRefresh, recordOnDisk, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { WRITE_REFUSED } from '../lib/erase-copy';
import { press, pressMouse, pressWithoutFocus, releaseMouse, typeInto } from '../testing/matrix-gestures';
import { cellText } from '../lib/blood-test-cell';
import { Sentry } from '../lib/sentry';
import { NO_CHOICES } from '@roadmap/health-core/upload-choices';
import type { UploadFile, UploadState } from '@roadmap/health-core/upload-flow';
import { sharedSave } from '../lib/upload-shared-save';
import { uploadSave } from '@roadmap/health-core/upload-save';
import { uploadReview } from '@roadmap/health-core/upload-review';
import { emptyHeld } from '../lib/upload-read';
const { scrubEvent: realScrubEvent } = await vi.importActual<typeof import('../lib/sentry')>('../lib/sentry');

vi.mock('../lib/build-flags', () => ({ LOCAL_FIRST: true, SHOPIFY_SURFACE: true }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// Every trackProductEvent call, recorded.
const tracked = vi.hoisted(() => ({ calls: [] as Array<[string, Record<string, unknown> | undefined]> }));
vi.mock('../lib/server-api', async original => {
  const real = await original<typeof import('../lib/server-api')>();
  return {
    ...real,
    trackProductEvent: (...args: Parameters<typeof real.trackProductEvent>) => {
      tracked.calls.push([args[0], args[1] as Record<string, unknown> | undefined]);
    },
  };
});
// The profile save refuses once when asked, as the store refuses a write (US-16 AC2a).
const refuse = vi.hoisted(() => ({ next: false, gate: null as null | Promise<void>, calls: 0 }));
// How many times the page re-reads the record (survey R8: a held change applied twice).
const reads = vi.hoisted(() => ({ count: 0 }));
// The next medication (`gate`) or screening (`screening`) save waits on this when asked: true lands it, false refuses it (US-15 AC10).
const listSave = vi.hoisted(() => ({ gate: null as null | Promise<boolean>, screening: null as null | Promise<boolean> }));
vi.mock('../lib/roadmap-data', async original => {
  const real = await original<typeof import('../lib/roadmap-data')>();
  return {
    ...real,
    loadLatestMeasurements: () => { reads.count++; return real.loadLatestMeasurements(); },
    // The lab read fails on every call when asked: a lasting failure of the first read's mirror (PR 1155 review R1).
    loadLabValues: () => failMirror.always ? Promise.reject(new Error('Synthetic test: lab read failed')) : real.loadLabValues(),
    saveChangedMeasurements: (...args: Parameters<typeof real.saveChangedMeasurements>) => {
      refuse.calls++;
      if (refuse.next) { refuse.next = false; return Promise.resolve({ ok: false }); }
      // Held on its way when asked: the store has taken the write, the page has not heard it land (US-34 AC8).
      const gate = refuse.gate;
      refuse.gate = null;
      const saved = real.saveChangedMeasurements(...args);
      return gate ? gate.then(() => saved) : saved;
    },
    saveMedicine: (...args: Parameters<typeof real.saveMedicine>) => {
      const gate = listSave.gate;
      listSave.gate = null;
      return gate ? gate.then(lands => lands && real.saveMedicine(...args)) : real.saveMedicine(...args);
    },
    saveScreening: (...args: Parameters<typeof real.saveScreening>) => {
      const gate = listSave.screening;
      listSave.screening = null;
      return gate ? gate.then((lands) => lands && real.saveScreening(...args)) : real.saveScreening(...args);
    },
  };
});
// The first read's mirror throws once when asked, as a malformed record would (PR 1155 review F1).
const failMirror = vi.hoisted(() => ({ next: false, threw: false, always: false }));
vi.mock('../hooks/useRecordReads', async original => {
  const real = await original<typeof import('../hooks/useRecordReads')>();
  return {
    ...real,
    mirrorRecord: (...args: Parameters<typeof real.mirrorRecord>) => {
      if (failMirror.next) { Object.assign(failMirror, { next: false, threw: true }); return Promise.reject(new Error('Synthetic test: mirror failed')); }
      return failMirror.always ? Promise.reject(new Error('Synthetic test: lab read failed')) : real.mirrorRecord(...args);
    },
  };
});
vi.mock('../lib/chat-api', async original => ({
  ...(await original<typeof import('../lib/chat-api')>()),
  listConversations: () => Promise.resolve(null), getChatGate: () => null,
}));
// The page's chat: its context (what it sends the model) and its edit target, as the reply lands (US-16 AC2).
const chat = vi.hoisted(() => ({ target: null as null | ChatEditTarget, context: null as null | (() => unknown) }));
vi.mock('./ChatEmbed', () => ({
  ChatEmbed: ({ onProposeEdit, guestInputs }: { onProposeEdit: ChatEditTarget; guestInputs: () => unknown }) => {
    chat.target = onProposeEdit;
    chat.context = guestInputs;
    return null;
  },
}));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
// Run once as a microtask queued in the first commit. Outside act, React runs the commit's
// passive effects as their own scheduler task once the commit's task yields; a first render
// longer than the scheduler's 5 ms slice (a real page's is) makes it yield, so the microtask
// lands between the page's mount read and its effects, as a store re-read resolving there
// would (survey R2). `inGap` records that it did, so a test cannot pass without the gap.
const atMount = vi.hoisted(() => ({ run: null as null | (() => void), effectsRan: false, inGap: false }));
// The modal's hand-back to the page, captured so a test can finish an upload (US-62 AC13).
const upload = vi.hoisted(() => ({
  complete: null as null | (() => void | Promise<void>),
}));
vi.mock('./UploadModal', async () => {
  const { useEffect, useLayoutEffect } = await import('react');
  return {
    UploadModal: ({ onComplete }: { onComplete: () => void | Promise<void> }) => {
      upload.complete = onComplete;
      if (atMount.run) for (const end = performance.now() + 20; performance.now() < end;) { /* a long first render */ }
      useLayoutEffect(() => {
        const run = atMount.run;
        atMount.run = null;
        if (!run) return;
        queueMicrotask(() => { atMount.inGap = !atMount.effectsRan; run(); });
      }, []);
      useEffect(() => { atMount.effectsRan = true; }, []);
      return null;
    },
  };
});
import { HealthTool } from './HealthTool';
import { loadUploadWindow } from '../testing/upload-window';

// Read at assertion time, not module load: a run that crosses local midnight stamps rows with the new day.
const localToday = () => localDay(new Date());
const calls = (name: string) => tracked.calls.filter(([n]) => n === name).map(([, m]) => m);
const unmounts: Array<() => void> = [];
/** The window's width as the page's media queries read it: a desktop, until a test turns it into a phone. */
const viewport = { mobile: false, listeners: new Set<(e: { matches: boolean }) => void>() };
/** The window resized or turned across 768 px: the page moves its form between the phone's tab and the desktop's column. */
const turn = (mobile: boolean) => act(() => { viewport.mobile = mobile; for (const l of [...viewport.listeners]) l({ matches: mobile }); });

// Fake timers that move with the clock: wait(ms) jumps a debounce at once, with
// the same duration. queueMicrotask, promises and React's scheduler stay real,
// so the mount-gap tests below still see their gap (`inGap` checks it).
useHealthToolLifecycle({ fakeTimers: true });
beforeEach(async () => {
  tracked.calls = [];
  refuse.next = false;
  refuse.gate = null;
  listSave.gate = null;
  listSave.screening = null;
  Object.assign(failMirror, { next: false, threw: false, always: false });
  Object.assign(atMount, { run: null, effectsRan: false, inGap: false });
  upload.complete = null;
  Object.assign(chat, { target: null, context: null });
  // React's development build writes window.event back after each handler it calls, and Vitest's
  // jsdom globals keep any value written to them: the last click stayed window.event for every
  // later test, so a later mount ran at click priority and flushed its effects with no gap.
  // Read it from jsdom again, as a browser does: an event only while it is dispatched.
  const dom = (globalThis as unknown as { jsdom: { window: Window } }).jsdom.window;
  Object.defineProperty(window, 'event', { configurable: true, get: () => dom.event, set() {} });
  vi.mocked(Sentry.captureException).mockClear();
  viewport.mobile = false;
  viewport.listeners.clear();
  vi.stubGlobal('matchMedia', (q: string) => ({
    get matches() { return q.includes('max-width') ? viewport.mobile : true; }, media: q,
    addEventListener(_: string, l: (e: { matches: boolean }) => void) { if (q.includes('max-width')) viewport.listeners.add(l); },
    removeEventListener(_: string, l: (e: { matches: boolean }) => void) { viewport.listeners.delete(l); },
  }));
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Synthetic test: no network'); }));
  trackLiveRefresh();
  await initRoadmapStore(new LocalStorageAdapter());
});
afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  stopLiveRefresh();
});

const activeWeights = async () => (await recordOnDisk()).measurements
  .filter((m) => m.metricType === 'weight' && m.status === 'active').map((m) => [m.value, m.recordedAt.slice(0, 10)]);

/** The tool, once the record has loaded, with About you's rows opened (US-62 AC12). */
async function open(): Promise<RenderResult> {
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('#heightCm, #heightFeet') ?? (openAboutYou(view.container), view.container.querySelector('.about-row'))).toBeTruthy());
  await wait(0);
  openAboutYou(view.container);
  return view;
}
const q = (view: RenderResult, sel: string) => view.container.querySelector(sel);
function type(input: Element | null, value: string) {
  if (!input) throw new Error('no input');
  act(() => { (input as HTMLElement).focus(); });
  fireEvent.change(input, { target: { value } });
}
const leave = (input: Element | null) => act(() => { (input as HTMLElement).blur(); });
const settle = (ms: number) => wait(ms);
/** Another writer changes the record, and the page is told (US-34). */
async function anotherWriter(write: () => Promise<unknown>) {
  await write();
  await flushRoadmapStore();
  await act(async () => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
}
/** A complete record: About you answered, one weight. */
async function completeRecord() {
  await saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3 }, {}, getShownErase());
  await addMeasurement('weight', 70, '2026-09-01', getShownErase());
  await flushRoadmapStore();
}
const mirror = () => loadFromLocalStorage();
/** What the strict scrubber sends for a capture tagged as useRecordApply tags it: the tags kept, the text replaced. */
function scrubbed(error: Error) {
  const [, hint] = vi.mocked(Sentry.captureException).mock.calls.find(([e]) => (e as Error).message === error.message)!;
  const { tags } = hint as { tags: Record<string, string> };
  const event = realScrubEvent({ type: undefined, tags, exception: { values: [{ type: 'Error', value: error.message }] } });
  return { tags: event?.tags, value: event?.exception?.values?.[0].value };
}
/** Another device erases the record, as its deleteUserData writes it, then starts its new record with `profile`; this tab is told. */
async function eraseFromAnotherDevice(profile: Partial<RoadmapFile['profile']> = {}) {
  const adapter = new LocalStorageAdapter();
  const { body, version } = await adapter.read(ROADMAP_FILE_NAME);
  const now = new Date(Date.now() + 1000).toISOString();
  const prior = migrateFile(body, { deviceId: 'other-device', now });
  const erased = migrateFile(null, { deviceId: 'other-device', now });
  const epoch = (prior.meta.eraseEpoch ?? 0) + 1;
  erased.schemaVersion = CURRENT_SCHEMA_VERSION;
  erased.erasedRows = { fromEpoch: epoch, ids: [...new Set(rowRootIds(prior))].sort() };
  erased.meta.eraseEpoch = epoch;
  erased.meta.erasedAt = now;
  if (Object.keys(profile).length) erased.profile = { ...erased.profile, ...profile, updatedAt: now };
  await adapter.write(ROADMAP_FILE_NAME, erased, version);
  await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: null })); });
}

// The upload window is a lazy chunk (US-12 AC34): mounted from the first render, as these tests expect.
beforeEach(async () => { await loadUploadWindow(); });

describe('US-34 AC4: a change announced before the page has shown its first read', () => {
  // Survey R2 (2026-11-10, PR 1155 review R1): the page reads the record as it first renders
  // and shows that read in its first passive effects. A change announced between the commit
  // and those effects first found no listener; then, applied at once, it was overwritten by
  // the stale first read, and an empty first read wiped the chat mirror (US-15 AC10). It is
  // held until the first read is shown, then applied.
  /** The tool as a browser renders it: outside act, so the commit's passive effects run in a later task. */
  async function openUnacted(): Promise<HTMLElement> {
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const was = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    root.render(<HealthTool />);
    unmounts.push(() => { root.unmount(); host.remove(); env.IS_REACT_ACT_ENVIRONMENT = was; });
    await waitFor(() => expect(atMount.effectsRan).toBe(true));
    expect(atMount.inGap).toBe(true); // the change was announced between the commit and the page's effects
    return host;
  }
  const announceWeight = () => {
    atMount.run = () => {
      void addMeasurement('weight', 82, localToday(), getShownErase()); // the store takes it at once
      window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT));
    };
  };
  const mirrorWeight = () => mirror()?.previousMeasurements.find((m) => m.metricType === 'weight')?.value;
  async function endsOn82(host: HTMLElement) {
    await waitFor(() => expect(calls('remote_change_applied')).toHaveLength(1), { timeout: 3000 });
    await waitFor(() => expect(mirrorWeight()).toBe(82));
    await vi.advanceTimersByTimeAsync(800); // past the first profile check (outside act, as the page runs here)
    expect(mirrorWeight()).toBe(82);
    expect(calls('remote_change_applied')).toHaveLength(1);
    // The page: a first-time weight field holds the saved weight as its value; the vitals matrix shows it as text.
    expect((host.querySelector('#weightKg') as HTMLInputElement | null)?.value ?? host.textContent).toContain('82');
  }

  it('US-34 AC4: a complete record: the weight announced in the gap ends on the page and in the mirror, counted once', async () => {
    await completeRecord();
    announceWeight();
    await endsOn82(await openUnacted());
  });

  it('US-34 AC4: a record with no profile, only a weight: the weight announced in the gap is not overwritten by the first read', async () => {
    await addMeasurement('weight', 80, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    announceWeight();
    await endsOn82(await openUnacted());
  });

  it('US-34 AC4, US-15 AC10: an empty record an assistant writes into in the gap: the mirror is not wiped, and holds the weight', async () => {
    announceWeight();
    await endsOn82(await openUnacted());
  });
});

describe('US-07 AC7: a lab eGFR added by hand reaches the chat mirror', () => {
  it('US-07 AC7: a lab eGFR saved through "Add a blood test" puts labEgfr in the chat mirror', async () => {
    await completeRecord();
    const view = await open();
    await waitFor(() => expect(mirror()?.inputs.heightCm).toBe(170));
    expect(mirror()?.labEgfr).toBeNull();
    fireEvent.click(await waitFor(() => view.getByRole('button', { name: '+ Add a blood test' })));
    fireEvent.change(view.getByRole('combobox', { name: 'Blood test' }), { target: { value: 'egfr' } });
    fireEvent.change(view.getByRole('textbox', { name: 'Result' }), { target: { value: '40' } });
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mirror()?.labEgfr).toMatchObject({ labEgfr: 40, labEgfrDate: localToday() }));
  });
});

describe('US-15 AC10, US-34: another writer\'s change reaches the chat mirror', () => {
  it('US-15 AC10: a weight another writer adds, applied by the page, is the mirror\'s latest weight', async () => {
    await completeRecord();
    await open();
    await waitFor(() => expect(mirror()?.previousMeasurements.find((m) => m.metricType === 'weight')?.value).toBe(70));
    await anotherWriter(() => addMeasurement('weight', 82, localToday(), getShownErase()));
    await waitFor(() => expect(calls('remote_change_applied')).toHaveLength(1));
    await waitFor(() => expect(mirror()?.previousMeasurements.find((m) => m.metricType === 'weight')?.value).toBe(82));
  });
});

describe('US-34 AC4: a change held behind an unsaved profile edit, then a refused write', () => {
  // Survey R8 (2026-11-10): the refused save's re-read shows the held change. It is the
  // re-read the change waited for, so the record is read once and the change counted as
  // it shows. Before, the refused re-read went around the relay and counted nothing, and
  // the clean form then released the held change into a second re-read.
  it('US-34 AC4: the refused height save\'s re-read shows the held change and counts it as it shows; the record is re-read once', async () => {
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    await completeRecord();
    const view = await open();
    // An unsaved profile edit: the height typed, still focused, its save on the timer.
    type(q(view, '#heightCm'), '171');
    await anotherWriter(() => saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1981, birthMonth: 3 }, { heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3 }, getShownErase()));
    expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1980'); // held
    expect(calls('remote_change_applied')).toEqual([]);
    refuse.next = true;
    reads.count = 0;
    leave(q(view, '#heightCm'));
    await waitFor(() => expect(alert).toHaveBeenCalledWith(WRITE_REFUSED), { timeout: 3000 });
    await waitFor(() => expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1981'));
    expect(calls('remote_change_applied')).toHaveLength(1);
    await settle(800); // past the profile save the clean form runs
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });
});

describe('US-34 AC4, US-62 AC13: an upload finishes while a change is held', () => {
  // PR 1155 review R2: the upload's re-read takes the held change in, so the record is read
  // once and the change counted once; the upload still answers the step it completes.
  it('US-34 AC4, US-62 AC13: one re-read, remote_change_applied once, and onboarding_step for the measurements the upload saved', async () => {
    await saveChangedMeasurements({ heightCm: 170 }, {}, getShownErase());
    await flushRoadmapStore();
    const view = await open();
    await waitFor(() => expect(upload.complete).toBeTruthy());
    type(q(view, '#heightCm'), '171'); // an unsaved profile edit, still focused
    await anotherWriter(() => saveChangedMeasurements({ heightCm: 170, sex: 'female' }, { heightCm: 170 }, getShownErase()));
    expect(calls('remote_change_applied')).toEqual([]); // held
    reads.count = 0;
    await act(async () => {
      await addMeasurement('weight', 80, localToday(), getShownErase()); // the upload's save
      await upload.complete!();
    });
    await waitFor(() => expect(calls('onboarding_step')).toEqual([{ step: 'measurements' }]));
    expect(calls('remote_change_applied')).toHaveLength(1);
    await settle(800); // past the profile save the edit scheduled
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });
});

describe('US-34 AC7: a unit system another device chose shows here at once', () => {
  // Brad 2026-11-10 (survey R1): the record's unit system is one fact. The
  // page applied it at load but not on a remote change, so the form held the
  // new system while every value still showed in the old one.
  it('US-34 AC7: the phone switches the record to US units; this page shows the weight in lb without a reload', async () => {
    await saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3, unitSystem: 'si' }, {}, getShownErase());
    await addMeasurement('weight', 70, '2026-09-01', getShownErase());
    await flushRoadmapStore();
    const view = await open();
    const weightRow = () => { showTables(view.container); return q(view, '.bt-vitals-card [data-metric="weight"]')?.textContent ?? ''; }; // saved days drawn once shown (US-62 AC57)
    await waitFor(() => expect(weightRow()).toContain(formatDisplayValue('weight', 70, 'si')));
    await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'conventional' }, { unitSystem: 'si' }, getShownErase()));
    await waitFor(() => expect(weightRow()).toContain(formatDisplayValue('weight', 70, 'conventional')), { timeout: 3000 });
  });
});

describe('US-04 AC1, US-34 AC7: a unit switch from another device never changes the meaning of a number being typed', () => {
  // Brad 2026-11-10: the record's unit system is held while a field has the
  // focus, and applies once it is left. A matrix draft cell carries the unit
  // it was typed in, so it keeps its quantity, shown in the new unit, with no
  // hold. PR 1135's reviewers found both scenarios below.
  const weightRow = (view: RenderResult) => { showTables(view.container); return q(view, '.bt-vitals-card [data-metric="weight"]')?.textContent ?? ''; }; // saved days drawn once shown (US-62 AC57)
  const lb180 = () => toCanonicalValue('weight', 180, 'conventional');
  /** Scenario A: a first-time weight typed in lb; the phone switches the record to SI mid-number. */
  async function weightTypedAcrossASwitch(): Promise<RenderResult> {
    await saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3, unitSystem: 'conventional' }, {}, getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />); // the onboarding's weight box, beside the height (US-62 AC13)
    await waitFor(() => expect(q(view, '#weightKg')).toBeTruthy());
    type(q(view, '#weightKg'), '18');
    await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'si' }, { unitSystem: 'conventional' }, getShownErase()));
    await settle(50);
    type(q(view, '#weightKg'), '180');
    leave(q(view, '#weightKg'));
    await waitFor(async () => expect(await activeWeights()).toHaveLength(1), { timeout: 3000 });
    return view;
  }

  it('US-04 AC1, US-34 AC7: a weight typed in lb across a remote switch to SI saves as lb (scenario A)', async () => {
    await weightTypedAcrossASwitch();
    const [[saved]] = await activeWeights();
    expect(saved).toBeCloseTo(lb180(), 1);
  });

  it('US-34 AC7: the held unit system applies once the field is left: the weight then shows in kg', async () => {
    const view = await weightTypedAcrossASwitch();
    await waitFor(() => expect(weightRow(view)).toContain(formatDisplayValue('weight', lb180(), 'si')), { timeout: 3000 });
  });

  /** The blood-test matrix's LDL row, once it is on the page. */
  const ldlRow = (view: RenderResult) => waitFor(() => {
    const row = Array.from(view.container.querySelectorAll<HTMLElement>('.bt-timeline .bt-row'))
      .find((r) => r.querySelector('.bt-name-label')?.textContent === 'LDL cholesterol');
    if (!row) throw new Error('no LDL row');
    return row;
  });
  const ldlDraft = async (view: RenderResult) => (await ldlRow(view)).querySelector('.bt-cell-draft input') as HTMLInputElement;
  const activeLdl = async () => toOldShape(await recordOnDisk()).measurements
    .filter((m) => m.metricType === 'ldl' && m.status === 'active').map((m) => m.value);
  /** A complete record in SI units. */
  async function siRecord() {
    await completeRecord();
    await saveChangedMeasurements({ unitSystem: 'si' }, {}, getShownErase());
    await flushRoadmapStore();
  }
  const toConventional = () => anotherWriter(() => saveChangedMeasurements({ unitSystem: 'conventional' }, { unitSystem: 'si' }, getShownErase()));

  it('US-04 AC1, US-34 AC7: an LDL drafted in mmol/L across a remote switch to US units saves as mmol/L (scenario B)', async () => {
    await siRecord();
    const view = await open();
    typeInto(await ldlDraft(view), '3.5'); // the cell keeps the focus
    await toConventional();
    await settle(50);
    press(q(view, '.alr-add-btn') as HTMLElement); // out of the matrix: the draft commits
    await waitFor(async () => expect(await activeLdl()).toEqual([3.5]), { timeout: 3000 });
    // Clean again: the record's US units show.
    await waitFor(async () => expect((await ldlRow(view)).textContent).toContain('mg/dL'), { timeout: 3000 });
  });

  it('US-04 AC1, US-34 AC7: a draft holding text with the focus elsewhere keeps its quantity: US units show at once, and it saves as mmol/L', async () => {
    await siRecord();
    const first = await open();
    typeInto(await ldlDraft(first), '3.5');
    first.unmount(); // the draft stays on the device, unsaved
    const view = await open();
    expect((await ldlDraft(view)).value).toBe('3.5');
    expect(document.activeElement?.matches('input, select, textarea')).toBe(false); // no field has the focus
    await toConventional();
    await settle(50);
    expect((await ldlDraft(view)).value).toBe(cellText('ldl', 3.5, 'conventional')); // US units at once, the quantity kept
    press(await ldlDraft(view)); // into the cell, nothing typed: a number typed now would be in mg/dL
    press(q(view, '.alr-add-btn') as HTMLElement);
    await waitFor(async () => expect(await activeLdl()).toEqual([3.5]), { timeout: 3000 });
    await waitFor(async () => expect((await ldlRow(view)).textContent).toContain('mg/dL'), { timeout: 3000 });
  });

  it('US-04 AC1, US-34 AC7: a draft across a remote switch and a turn of the phone keeps its quantity: the LDL saves as mmol/L (PR 1135 B1)', async () => {
    await siRecord();
    const view = await open();
    await settle(50); // About you's opened rows take the focus a frame later (AboutYou's open); a leave would commit the draft
    typeInto(await ldlDraft(view), '3.5');
    act(() => { (document.activeElement as HTMLElement | null)?.blur(); }); // the focus off, the draft holding text
    await toConventional();
    await settle(50);
    expect((await ldlDraft(view)).value).toBe(cellText('ldl', 3.5, 'conventional')); // US units at once, the quantity kept
    turn(true); // the form moves into the phone's tab: InputPanel mounts again
    await settle(50);
    turn(false);
    await settle(50);
    press(await ldlDraft(view)); // into the cell, nothing typed
    press(q(view, '.alr-add-btn') as HTMLElement);
    await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
    expect(await activeLdl()).toEqual([3.5]);
  });

  it('US-04 AC1, US-34 AC7: a draft this tab holds keeps its quantity after another tab empties the kept copy (PR 1135 Codex R2)', async () => {
    await siRecord();
    const first = await open();
    typeInto(await ldlDraft(first), '3.5');
    first.unmount(); // the draft stays on the device, unsaved
    const view = await open(); // this tab restores it
    await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
    expect((await ldlDraft(view)).value).toBe('3.5');
    for (const key of draftKeys(BT_TIMELINE_DRAFT_KEY)) localStorage.removeItem(key); // another tab emptied the kept copy
    await toConventional();
    await settle(50);
    expect((await ldlDraft(view)).value).toBe(cellText('ldl', 3.5, 'conventional')); // US units at once, the quantity kept
    press(await ldlDraft(view)); // into the cell, nothing typed: a number typed now would be in mg/dL
    press(q(view, '.alr-add-btn') as HTMLElement);
    await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
    expect(await activeLdl()).toEqual([3.5]);
  });

  // Brad 2026-10-13: a unit chosen here says what the numbers typed are in
  // (useUnits counts the choice; the matrix re-reads its typed cells).
  it('US-05 AC2: 3.5 typed into LDL, then its own chip to mg/dL: it reads 3.5 mg/dL, asks, and saves so', async () => {
    await siRecord();
    const view = await open();
    await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
    typeInto(await ldlDraft(view), '3.5');
    const chip = (await ldlRow(view)).querySelector('.bt-unit-chip') as HTMLElement;
    pressMouse(chip); releaseMouse(chip);
    expect((await ldlDraft(view)).value).toBe('3.5');
    press(await ldlDraft(view));
    press(q(view, '.alr-add-btn') as HTMLElement);
    await settle(900);
    fireEvent.click(view.getByRole('button', { name: 'Save 3.5 mg/dL', hidden: true })); // US-03 AC7 asks first
    await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
    expect((await activeLdl())[0]).toBeCloseTo(toCanonicalValue('ldl', 3.5, 'conventional'), 6);
  });

  // Brad 2026-11-10 (PR 1147 re-check R1, option a): the page's Units pill
  // re-reads a hand-typed cell its press could not commit.
  it('US-05 AC2: "135" typed into LDL in mmol/L, refused, then the Units pill: it saves 135 mg/dL', async () => {
    await siRecord();
    const view = await open();
    await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
    typeInto(await ldlDraft(view), '135');
    const pill = await waitFor(() => {
      const el = q(view, '.unit-toggle-pill');
      if (!el) throw new Error('no unit pill');
      return el as HTMLElement;
    });
    pressMouse(pill); releaseMouse(pill);
    await waitFor(async () => expect((await ldlDraft(view)).getAttribute('aria-invalid')).toBe('false'));
    expect((await ldlDraft(view)).value).toBe('135');
    press(await ldlDraft(view));
    press(q(view, '.alr-add-btn') as HTMLElement);
    await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
    expect((await activeLdl())[0]).toBeCloseTo(toCanonicalValue('ldl', 135, 'conventional'), 6);
  });

  // A draft kept from an earlier visit carries the unit it was typed in. The
  // record's system at load, and a preference another tab set, never re-read it.
  describe('US-04 AC1, US-34 AC7: a kept LDL draft typed in mmol/L saves as mmol/L, whatever the units at load', () => {
    const keptDraft = () => localStorage.setItem(BT_TIMELINE_DRAFT_KEY, JSON.stringify({
      draft: { values: { ldl: '3.5' } }, backfills: {}, meta: { 'new|ldl': { unit: 'si', typedOn: 'an earlier load' } },
    }));
    async function loadAndCommit(preference: 'si' | 'conventional', recorded: 'si' | 'conventional') {
      await completeRecord();
      await saveChangedMeasurements({ unitSystem: recorded }, {}, getShownErase());
      await flushRoadmapStore();
      keptDraft();
      localStorage.setItem('health_roadmap_unit_system', preference);
      const view = await open();
      await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
      press(await ldlDraft(view)); // into the cell, nothing typed
      press(q(view, '.alr-add-btn') as HTMLElement); // and out: the draft commits
      await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
      return view;
    }
    it('the record switched to US units since: it shows in mg/dL and saves 3.5 mmol/L', async () => {
      const view = await loadAndCommit('si', 'conventional');
      expect((await ldlRow(view)).textContent).toContain('mg/dL');
      expect(await activeLdl()).toEqual([3.5]);
    });
    it('another tab set this device to US units too (Codex): it saves 3.5 mmol/L', async () => {
      await loadAndCommit('conventional', 'conventional');
      expect(await activeLdl()).toEqual([3.5]);
    });
    it('another tab set this device to US units, the record still SI: it saves 3.5 mmol/L', async () => {
      await loadAndCommit('conventional', 'si');
      expect(await activeLdl()).toEqual([3.5]);
    });
    // Adversary R4 (PR 1147): a cell kept before cells carried their unit is
    // read in the units this device showed before the record applied, not
    // the record's, which the matrix may mount after.
    it('kept with no unit, this device in SI, the record in US units: it saves 3.5 mmol/L', async () => {
      await completeRecord();
      await saveChangedMeasurements({ unitSystem: 'conventional' }, {}, getShownErase());
      await flushRoadmapStore();
      localStorage.setItem(BT_TIMELINE_DRAFT_KEY, JSON.stringify({ draft: { values: { ldl: '3.5' } }, backfills: {}, meta: {} }));
      localStorage.setItem('health_roadmap_unit_system', 'si');
      const view = await open();
      await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
      press(await ldlDraft(view));
      press(q(view, '.alr-add-btn') as HTMLElement);
      await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
      expect(await activeLdl()).toEqual([3.5]);
    });
    // Adversary R3 (PR 1147): the vitals too. A weight kept before 2026-09-24 has no unit.
    it('a weight kept with no unit, this device in US units, the record in SI: 180 saves as 180 lb', async () => {
      await completeRecord();
      await saveChangedMeasurements({ unitSystem: 'si' }, {}, getShownErase());
      await flushRoadmapStore();
      localStorage.setItem(VITALS_DRAFT_KEY, JSON.stringify({ draft: { values: { weight: '180' } }, backfills: {}, meta: {} }));
      localStorage.setItem('health_roadmap_unit_system', 'conventional');
      const view = await open();
      await settle(50);
      const cell = await waitFor(() => {
        const input = q(view, '.bt-vitals-card [data-metric="weight"] .bt-cell-draft input');
        if (!input) throw new Error('no weight draft cell');
        return input as HTMLElement;
      });
      press(cell);
      press(q(view, '.alr-add-btn') as HTMLElement);
      await waitFor(async () => expect(await activeWeights()).toHaveLength(2), { timeout: 3000 });
      const today = (await activeWeights()).find(([, day]) => day === localToday())!;
      expect(today[0]).toBeCloseTo(toCanonicalValue('weight', 180, 'conventional'), 1);
    });
  });

  it('US-11 AC6: a remote erase while a field is focused still applies at once: the form empties, and the erased record\'s units show', async () => {
    await siRecord();
    const view = await open();
    type(q(view, '#heightCm'), '171'); // focused, unsaved
    // The erasing device then chose US units in its new record: they show at once, never held.
    await eraseFromAnotherDevice({ unitSystem: 'conventional' });
    // The saved answers and the weight go. (The focused height box keeps its own typed
    // text, InputPanel's rawInputs, as before this change.)
    await waitFor(() => expect((q(view, '#birthYear') as HTMLInputElement | null)?.value ?? '').toBe(''), { timeout: 3000 });
    expect(view.queryByRole('radio', { name: 'Female', checked: true })).toBeNull();
    expect(await activeWeights()).toEqual([]);
    expect(q(view, '#heightFeet')).toBeTruthy(); // the height in ft/in, though the cm box had the focus
  });

  it('US-34 AC4, US-11 AC6 (PR 1155 review F1): the first read fails part-way; a remote erase still applies, and the failure is reported', async () => {
    await completeRecord();
    failMirror.next = true; // the first read throws after it has shown the record
    const view = await open();
    await waitFor(() => expect(failMirror.threw).toBe(true));
    await settle(50);
    await eraseFromAnotherDevice();
    await waitFor(() => expect((q(view, '#birthYear') as HTMLInputElement | null)?.value ?? '').toBe(''), { timeout: 3000 });
    expect(view.queryByRole('radio', { name: 'Female', checked: true })).toBeNull();
    // Reported as the unhandled rejection reached Sentry before, tagged so the strict scrubber strips its text (PR 1155 review R4).
    expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledWith(new Error('Synthetic test: mirror failed'), { tags: { area: 'cloud-sync', op: 'load' } });
    expect(scrubbed(new Error('Synthetic test: mirror failed'))).toEqual({ tags: { area: 'cloud-sync', op: 'load' }, value: 'Health record operation failed' });
  });

  // H37 (L2; a refactor guard, passes before H37 too): the saves' gate is the erase machine's first read,
  // open only once that read shows. A read that fails part-way has shown the form, but its saves stay off.
  it.each([
    ['shows', false, { height: 171, ldl: [3.5] }],
    ['fails part-way', true, { height: 170, ldl: [] }],
  ])('H37, US-34 AC4: the first read %s: a height left and a blood-test value saved are written only when it showed', async (_case, fails, written) => {
    await siRecord();
    failMirror.next = fails; // the first read throws after it has shown the record
    const view = await open();
    await waitFor(() => expect(failMirror.threw).toBe(fails));
    await settle(50); // About you's opened rows take the focus a frame later
    type(q(view, '#heightCm'), '171');
    leave(q(view, '#heightCm'));
    await settle(600); // past the profile save's debounce
    typeInto(await ldlDraft(view), '3.5');
    press(q(view, '.alr-add-btn') as HTMLElement); // out of the matrix: the draft's Save
    await settle(600);
    if (!fails) await waitFor(async () => expect(await activeLdl()).toEqual(written.ldl), { timeout: 3000 });
    expect((await recordOnDisk()).profile.heightCm).toBe(written.height);
    expect(await activeLdl()).toEqual(written.ldl);
  });

  it('US-34 AC4 (PR 1155 review R1): the first read fails for a lasting reason; a remote change then fails too: reported, never unhandled, and not shown', async () => {
    await completeRecord();
    failMirror.always = true; // every mirror of the record fails: the first read's, and each re-read's
    const view = await open();
    await waitFor(() => expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledTimes(1));
    await anotherWriter(() => saveChangedMeasurements({ birthYear: 1975 }, { birthYear: 1980 }, getShownErase()));
    await waitFor(() => expect(vi.mocked(Sentry.captureException)).toHaveBeenCalledTimes(2));
    expect(vi.mocked(Sentry.captureException).mock.calls.map(([e, hint]) => [(e as Error).message, hint])).toEqual([
      ['Synthetic test: lab read failed', { tags: { area: 'cloud-sync', op: 'load' } }],
      ['Synthetic test: lab read failed', { tags: { area: 'cloud-sync', op: 'load' } }],
    ]);
    await settle(50);
    // The re-read failed before it showed the record: the page keeps the first read's answer.
    expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1980');
  });

  // The units machine (packages/health-core/src/units-machine.ts; survey H1, H2, H9, 2026-11-10). A unit
  // control's press commits from the units the person saw at the press, never from a
  // held system the press released first (H1); this tab's switch is unsaved, and holds
  // another writer's change, until its save lands (H2); a field that unmounts while it
  // holds the record's units lets them go (H9).
  describe('US-34 AC7a: a unit control pressed while the record\'s units are held, and a switch until it is saved', () => {
    const nextFrame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(undefined))); });
    const unitPill = (view: RenderResult) => waitFor(() => {
      const el = view.container.querySelector<HTMLElement>('.unit-toggle-pill[aria-label^="Switch units"]');
      if (!el) throw new Error('no unit pill');
      return el;
    });
    const pillSays = async (view: RenderResult) => (await unitPill(view)).getAttribute('aria-label');
    const US = 'Switch units. Current: US';
    const METRIC = 'Switch units. Current: Metric';
    const recordUnits = async () => (await recordOnDisk()).profile.unitSystem;
    const ldlChip = async (view: RenderResult) => (await ldlRow(view)).querySelector('.bt-unit-chip') as HTMLElement;
    /** An SI record on the page, `typed` in LDL (the cell keeps the focus), and US units held. "135" is out of range in mmol/L, so the press cannot commit it. */
    async function heldWhileTyping(typed = '135'): Promise<RenderResult> {
      await siRecord();
      const view = await open();
      await settle(50); // About you's opened rows take the focus a frame later; a leave would commit the draft
      typeInto(await ldlDraft(view), typed);
      await toConventional();
      await settle(50);
      expect(await pillSays(view)).toBe(METRIC); // held
      return view;
    }
    async function pillChoseUs(view: RenderResult) {
      expect(await pillSays(view)).toBe(US);
      expect((await ldlDraft(view)).value).toBe('135');
      expect((await ldlDraft(view)).getAttribute('aria-invalid')).toBe('false'); // 135 mg/dL
      expect((await ldlChip(view)).textContent).toBe('mg/dL');
      await settle(700);
      expect(await recordUnits()).toBe('conventional');
      expect(await pillSays(view)).toBe(US);
    }

    it('US-34 AC7a (H1, Chrome order): the pill pressed from a focused LDL with US units held: the press takes the focus, then the click: US units, 135 mg/dL, saved', async () => {
      const view = await heldWhileTyping();
      const pill = await unitPill(view);
      pressMouse(pill);
      await nextFrame(); // main released the held units here, then the click toggled back from them
      releaseMouse(pill);
      await pillChoseUs(view);
    });

    it('US-34 AC7a (H1, Safari order): the press blurs LDL and nothing takes the focus, then the click: US units, 135 mg/dL, saved', async () => {
      const view = await heldWhileTyping();
      const pill = await unitPill(view);
      pressWithoutFocus(pill);
      await nextFrame();
      releaseMouse(pill);
      await pillChoseUs(view);
    });

    it('US-34 AC7a (H1): the click arrives two frames after the release (WebKit promises no frame): still US units, 135 mg/dL, saved', async () => {
      const view = await heldWhileTyping();
      const pill = await unitPill(view);
      pressWithoutFocus(pill);
      await nextFrame();
      fireEvent.pointerUp(pill);
      fireEvent.mouseUp(pill);
      await nextFrame();
      await nextFrame();
      expect(await pillSays(view)).toBe(METRIC); // a press not yet resolved releases nothing
      fireEvent.click(pill);
      await pillChoseUs(view);
    });

    it('US-34 AC7a (H1): the Height pill pressed from a focused height box with US units held: ft/in, saved as US units', async () => {
      await siRecord();
      const view = await open();
      await settle(50);
      act(() => (q(view, '#heightCm') as HTMLElement).focus());
      await toConventional();
      await settle(50);
      expect(q(view, '#heightCm')).toBeTruthy(); // held
      const pill = q(view, 'label[for="heightCm"] .unit-toggle-pill') as HTMLElement;
      pressMouse(pill);
      await nextFrame();
      releaseMouse(pill);
      await waitFor(() => expect(q(view, '#heightFeet')).toBeTruthy());
      await settle(700);
      expect(await recordUnits()).toBe('conventional');
      expect(q(view, '#heightFeet')).toBeTruthy();
    });

    it('US-34 AC7a, US-05 AC2 (H1, a row chip): 3.5 typed into LDL with US units held, then its chip: 3.5 mg/dL, read and saved so; a second press goes to mmol/L', async () => {
      const view = await heldWhileTyping('3.5');
      const chip = await ldlChip(view);
      pressMouse(chip);
      await nextFrame();
      releaseMouse(chip);
      await nextFrame(); // the held US units apply a frame after the chip (Q4)
      expect((await ldlDraft(view)).value).toBe('3.5');
      expect((await ldlChip(view)).textContent).toBe('mg/dL');
      await waitFor(async () => expect(await pillSays(view)).toBe(US));
      press(await ldlDraft(view));
      press(q(view, '.alr-add-btn') as HTMLElement);
      await settle(900);
    fireEvent.click(view.getByRole('button', { name: 'Save 3.5 mg/dL', hidden: true })); // US-03 AC7 asks first
      await waitFor(async () => expect(await activeLdl()).toHaveLength(1), { timeout: 3000 });
      expect((await activeLdl())[0]).toBeCloseTo(toCanonicalValue('ldl', 3.5, 'conventional'), 6);
      const again = await ldlChip(view);
      pressMouse(again); releaseMouse(again);
      expect((await ldlChip(view)).textContent).toBe('mmol/L');
    });

    it('US-34 AC7a, US-05 AC2: a chip\'s choice is kept as a unit: LDL in mg/dL by its chip, 3.5 typed, US units held, the chip to mmol/L: the held US units apply and LDL stays 3.5 mmol/L', async () => {
      localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify({ ldlC: 'conventional' }));
      const view = await heldWhileTyping('3.5');
      const chip = await ldlChip(view);
      expect(chip.textContent).toBe('mg/dL');
      pressMouse(chip);
      await nextFrame();
      releaseMouse(chip);
      await nextFrame();
      await waitFor(async () => expect(await pillSays(view)).toBe(US));
      expect((await ldlChip(view)).textContent).toBe('mmol/L');
      expect((await ldlDraft(view)).value).toBe('3.5');
      press(await ldlDraft(view));
      press(q(view, '.alr-add-btn') as HTMLElement);
      await waitFor(async () => expect(await activeLdl()).toEqual([3.5]), { timeout: 3000 });
    });

    /** A complete SI record on the page, nothing focused, and the pill clicked to US units. */
    async function switchedToUs(): Promise<RenderResult> {
      await siRecord();
      const view = await open();
      await settle(50);
      act(() => { (document.activeElement as HTMLElement | null)?.blur(); });
      const pill = await unitPill(view);
      pressMouse(pill); releaseMouse(pill);
      expect(await pillSays(view)).toBe(US);
      return view;
    }
    const weightRow = (view: RenderResult) => { showTables(view.container); return q(view, '.bt-vitals-card [data-metric="weight"]')?.textContent ?? ''; }; // saved days drawn once shown (US-62 AC57)

    it('US-34 AC4, AC7a (H2): another writer adds a weight inside the switch\'s 500 ms: US units stay and save, and the weight shows, counted once', async () => {
      const view = await switchedToUs();
      await anotherWriter(() => addMeasurement('weight', 72, '2026-10-01', getShownErase()));
      await settle(800);
      expect(await pillSays(view)).toBe(US);
      expect(await recordUnits()).toBe('conventional');
      await waitFor(() => expect(weightRow(view)).toContain(formatDisplayValue('weight', 72, 'conventional')));
      expect(calls('remote_change_applied')).toHaveLength(1);
    });

    it('US-34 AC4, AC7a (H2, Q1): the other device sets SI units inside the window: this tab\'s later US units stay and save', async () => {
      const view = await switchedToUs();
      await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'si' }, { unitSystem: 'conventional' }, getShownErase()));
      await settle(800);
      expect(await pillSays(view)).toBe(US);
      expect(await recordUnits()).toBe('conventional');
    });

    it('US-34 AC4, AC7a: switched to US units, the other device writes US, then the pill back to SI before the save: the record and the page read SI', async () => {
      const view = await switchedToUs();
      await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'conventional' }, { unitSystem: 'si' }, getShownErase()));
      const pill = await unitPill(view);
      pressMouse(pill); releaseMouse(pill);
      expect(await pillSays(view)).toBe(METRIC);
      await settle(800);
      expect(await recordUnits()).toBe('si');
      expect(await pillSays(view)).toBe(METRIC);
    });

    it('US-34 AC7a (H2): an upload finishes inside the switch\'s 500 ms: its re-read keeps US units, and they save', async () => {
      const view = await switchedToUs();
      await waitFor(() => expect(upload.complete).toBeTruthy());
      await act(async () => { await upload.complete!(); });
      expect(await pillSays(view)).toBe(US);
      await settle(800);
      expect(await recordUnits()).toBe('conventional');
      expect(await pillSays(view)).toBe(US);
    });

    it('US-34 AC7a (H9): LDL focused with US units held, then the window turns across 768 px: the field unmounts, and US units show with no other leave', async () => {
      const view = await heldWhileTyping('3.5');
      turn(true); // the form moves into the phone's tab: the focused cell unmounts
      await settle(50);
      turn(false);
      await settle(50);
      expect(await pillSays(view)).toBe(US);
    });

    // PR 1204 review (Codex R1): the first-time weight box's own pill was no unit control,
    // so the press released the held units and the click toggled from them.
    it('US-34 AC7a: 60 typed in the weight box in lb, SI held, then the box\'s lbs pill: kg chosen, and 60 lb kept', async () => {
      await saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3, unitSystem: 'conventional' }, {}, getShownErase());
      await flushRoadmapStore();
      const view = render(<HealthTool />);
      await waitFor(() => expect(q(view, '#weightKg')).toBeTruthy());
      await settle(50); // the page's own focus moves land first
      // Two digits that could still grow ("60" toward 600 lb): the landing waits 800 ms
      // (useAutoAdvance), so the box keeps the focus; "180" lands at once and moves it.
      type(q(view, '#weightKg'), '60');
      await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'si' }, { unitSystem: 'conventional' }, getShownErase()));
      await settle(50);
      expect(document.activeElement?.id).toBe('weightKg');
      const pill = () => q(view, 'label[for="weightKg"] .unit-toggle-pill') as HTMLElement;
      expect(pill().textContent).toBe('lbs'); // held
      pressMouse(pill());
      await nextFrame();
      releaseMouse(pill());
      await nextFrame();
      expect(pill().textContent).toBe('kg');
      await waitFor(async () => expect(await activeWeights()).toHaveLength(1), { timeout: 3000 });
      expect((await activeWeights())[0][0]).toBeCloseTo(toCanonicalValue('weight', 60, 'conventional'), 1);
    });

    // PR 1204 review F3: main's rule. A chip turned back to the system's unit follows the system again.
    it('US-05 AC2: SI, LDL\'s chip to mg/dL and back to mmol/L, then the record switches to US units: LDL follows, in mg/dL', async () => {
      await siRecord();
      const view = await open();
      await settle(50);
      const click = async () => { const chip = await ldlChip(view); pressMouse(chip); releaseMouse(chip); };
      await click();
      expect((await ldlChip(view)).textContent).toBe('mg/dL');
      await click();
      expect((await ldlChip(view)).textContent).toBe('mmol/L');
      await toConventional();
      await waitFor(async () => expect((await ldlChip(view)).textContent).toBe('mg/dL'));
    });

    // PR 1204 review F4: a page whose first read failed never saves, so its switch must not hold changes for good.
    it('US-34 AC4, AC7a: the first read fails part-way, then the pill: another writer\'s change still applies', async () => {
      await completeRecord();
      failMirror.next = true; // the first read throws after it has shown the record: the page's saves stay off
      const view = await open();
      await waitFor(() => expect(failMirror.threw).toBe(true));
      await settle(50);
      const pill = await unitPill(view);
      pressMouse(pill); releaseMouse(pill);
      await anotherWriter(() => saveChangedMeasurements({ birthYear: 1975 }, { birthYear: 1980 }, getShownErase()));
      await waitFor(() => expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1975'), { timeout: 3000 });
    });

    // PR 1204 review R3: a page that cannot save never stays switching, which would drop
    // every later offer and force its own units into each re-read.
    it('US-34 AC7a: the first read fails part-way, the pill to US units, then another device writes SI: the page shows SI', async () => {
      await siRecord();
      failMirror.next = true;
      const view = await open();
      await waitFor(() => expect(failMirror.threw).toBe(true));
      await settle(50);
      const pill = await unitPill(view);
      pressMouse(pill); releaseMouse(pill);
      expect(await pillSays(view)).toBe(US);
      await anotherWriter(() => saveChangedMeasurements({ unitSystem: 'si', birthYear: 1975 }, { unitSystem: 'conventional', birthYear: 1980 }, getShownErase()));
      await waitFor(() => expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1975'), { timeout: 3000 });
      expect(await pillSays(view)).toBe(METRIC);
    });
  });
});

describe('US-34 AC4a: the page\'s own save re-reads the values, and a held change stays held', () => {
  // Three re-reads went around the relay (useLongitudinalSave's finish, handleCorrectValue,
  // moveTest.move). They read the values only, never the form, the saved copy, the units or
  // the lists, and must not take in a change held behind a dirty profile: the save that
  // cleans the profile applies it, read once more and counted once.
  /** About you answered, two LDL tests, no weight: the first-time weight field shows (US-62 AC13). */
  async function recordWithLdl() {
    await saveChangedMeasurements({ heightCm: 170, sex: 'female', birthYear: 1980, birthMonth: 3 }, {}, getShownErase());
    await addMeasurement('ldl', 3.9, '2026-01-10', getShownErase());
    await addMeasurement('ldl', 2.1, '2026-08-15', getShownErase()); // the latest
    await flushRoadmapStore();
  }
  /** A field of About you; its rows opened again when a save closed them (US-62 AC12). */
  const field = (view: RenderResult, id: string) => {
    if (!q(view, `#${id}`)) act(() => openAboutYou(view.container));
    return (q(view, `#${id}`) as HTMLInputElement).value;
  };
  const mirrorOf = (metric: string) => mirror()?.previousMeasurements.find((m) => m.metricType === metric)?.value;
  /** A height out of range, left: the store refuses it, it stays in its field, and the profile stays dirty (US-02 AC5). */
  async function heightOutOfRange(view: RenderResult) {
    type(q(view, '#heightCm'), '400');
    leave(q(view, '#heightCm'));
    await settle(700);
    expect(field(view, 'heightCm')).toBe('400');
  }
  /** As heightOutOfRange, then a valid birth month whose save is still on its way: a remote change holds behind
   *  it (an out-of-range value alone holds nothing, US-34 AC13). The next profile save, or a re-read, ends the hold. */
  async function heightOnItsWay(view: RenderResult) {
    await heightOutOfRange(view);
    refuse.gate = new Promise<void>(() => {}); // never lands: the saves after it go through
    field(view, 'birthMonth');
    fireEvent.change(q(view, '#birthMonth')!, { target: { value: '4' } });
    await settle(600);
  }
  /** Another writer changes the birth year: held behind the profile still being saved. */
  async function heldBirthYear(view: RenderResult) {
    await anotherWriter(() => saveChangedMeasurements({ birthYear: 1981 }, { birthYear: 1980 }, getShownErase()));
    await settle(50);
    expect(field(view, 'birthYear')).toBe('1980');
    expect(calls('remote_change_applied')).toEqual([]);
  }
  const ldlRow = (view: RenderResult) => Array.from(view.container.querySelectorAll<HTMLElement>('.bt-timeline .bt-row'))
    .find((r) => r.querySelector('.bt-name-label')?.textContent === 'LDL cholesterol')!;
  // endsHold: the save first flushes the profile's (useLongitudinalSave), and that save settles, refused or not (AC8).
  const OWN_SAVES: Array<[string, (view: RenderResult) => Promise<void>, (view: RenderResult) => void | Promise<void>, endsHold: boolean]> = [
    // Since H71 (2026-11-13) a record with data but no weight shows a Weight row, not a field: its page's Add saves.
    ['the Weight page\'s Add (useLongitudinalSave)', async (view) => {
      fireEvent.click(Array.from(view.container.querySelectorAll<HTMLElement>('.md-row')).find((r) => r.querySelector('.md-row-label')?.textContent === 'Weight')!);
      const page = await waitFor(() => { const p = q(view, '.mh-page-host .md-page'); expect(p).not.toBeNull(); return p as HTMLElement; });
      fireEvent.change(within(page).getByLabelText(/^Value/), { target: { value: '72' } });
      fireEvent.click(within(page).getByRole('button', { name: 'Add' }));
      await waitFor(() => expect(mirrorOf('weight')).toBe(72));
    }, async () => {
      expect((await activeWeights()).length).toBe(1);
    }, true],
    ['a correction from the saved-value editor (handleCorrectValue)', async (view) => {
      showTables(view.container); // the saved days are drawn once the table shows (US-62 AC57)
      const cells = ldlRow(view).querySelectorAll('.bt-cell-clickable');
      fireEvent.click(cells[cells.length - 1]);
      const editor = ldlRow(view).querySelector('.bt-cell-correcting input') as HTMLInputElement;
      fireEvent.change(editor, { target: { value: '1.9' } });
      fireEvent.keyDown(editor, { key: 'Enter' });
      await waitFor(() => expect(mirrorOf('ldl')).toBe(1.9), { timeout: 3000 });
    }, async (view) => {
      expect(ldlRow(view).textContent).toContain('1.9');
    }, false],
    ['a blood test moved to its day (moveTest.move)', async (view) => {
      showTables(view.container);
      const header = Array.from(view.container.querySelectorAll<HTMLElement>('.bt-timeline .bt-cell-movable'))
        .find((b) => b.querySelector('input')!.value === '2026-08-15')!;
      fireEvent.change(header.querySelector('input[type="date"]')!, { target: { value: '2025-12-01' } });
      fireEvent.click(within(view.container.querySelector('.bt-move-panel') as HTMLElement).getByRole('button', { name: 'Move' }));
      await waitFor(() => expect(mirrorOf('ldl')).toBe(3.9), { timeout: 3000 }); // 2.1 now drawn before 3.9
    }, async (view) => {
      expect(Array.from(view.container.querySelectorAll<HTMLInputElement>('.bt-timeline .bt-cell-movable input')).map((i) => i.value))
        .toContain('2025-12-01');
    }, false],
  ];

  it.each(OWN_SAVES)('US-34 AC4a: %s, nothing held: the values, matrix and chat mirror refresh in one read; the form is left alone', async (_name, save, shows) => {
    await recordWithLdl();
    const view = await open();
    await heightOutOfRange(view);
    reads.count = 0;
    await save(view);
    await settle(50);
    await shows(view);
    expect(reads.count).toBe(1);
    expect(field(view, 'heightCm')).toBe('400'); // the refused height stays in its field
    expect(calls('remote_change_applied')).toEqual([]);
  });

  it.each(OWN_SAVES.filter(([, , , endsHold]) => !endsHold))('US-34 AC4a: %s, a change held: one read, the held profile change still waits, then applies once when the profile is clean', async (_name, save, shows) => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    reads.count = 0;
    await save(view);
    await settle(50);
    await shows(view);
    expect(reads.count).toBe(1);
    expect(field(view, 'birthYear')).toBe('1980'); // still held
    expect(field(view, 'heightCm')).toBe('400');
    expect(calls('remote_change_applied')).toEqual([]);
    // The profile is made clean: the held change applies, counted once, and the record keeps it.
    type(q(view, '#heightCm'), '171');
    leave(q(view, '#heightCm'));
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect((await recordOnDisk()).profile.birthYear).toBe(1981);
  });

  it.each(OWN_SAVES.filter(([, , , endsHold]) => endsHold))('US-34 AC4a, AC8 (H14): %s, a change held: the profile save it flushes first settles, refused, so the held change shows once; 400 stays', async (_name, save, shows) => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    reads.count = 0;
    await save(view);
    await settle(50);
    await shows(view);
    expect(reads.count).toBe(2); // the held change's record read, then the save's own values read
    expect(field(view, 'birthYear')).toBe('1981');
    expect(field(view, 'heightCm')).toBe('400');
    await settle(800);
    expect(calls('remote_change_applied')).toHaveLength(1);
  });

  // US-34 AC9 (H15): the chat mirror carries the profile the page shows, held or not.
  /** The context the bubble and the chatbot embed send the model (lib/storage loadGuestInputs), as a plain record. */
  const mirrorContext = () => (loadGuestInputs() ?? {}) as Record<string, unknown>;
  /** The keys whose values differ between two contexts. */
  const differ = (a: Record<string, unknown>, b: Record<string, unknown>) =>
    [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).sort();
  const banner = () => document.body.querySelector('.chat-profile-proposal[role="status"]') as HTMLElement | null;

  it('US-34 AC9 (H15): under a hold, an own save\'s read leaves the chat\'s context on the profile the page shows; only the corrected value moves', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    const shown = mirrorContext(); // the context the page's own record builds, before the other device's change
    expect(shown.birthYear).toBe(1980);
    await heldBirthYear(view);
    await OWN_SAVES[1][1](view); // a correction's save, and its values read (the Weight page's ends the hold, AC8)
    await settle(50);
    expect(field(view, 'birthYear')).toBe('1980');
    expect(mirror()?.inputs.birthYear).toBe(1980); // was the held 1981 (the pin this flips)
    // Nothing more is sent than the page's own values build: the same keys, only the corrected LDL and its history moved.
    const held = mirrorContext();
    expect(differ(shown, held)).toEqual(['ldlC', 'measurementHistory']);
    expect(held.ldlC).toBe(1.9);
    expect(calls('remote_change_applied')).toEqual([]);
  });

  it('US-34 AC9 (H15): the hold ends: the mirror takes the applied record in that read, written once, and a later own save keeps it', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    await OWN_SAVES[1][1](view); // its values read lands under the hold
    await settle(50);
    expect(mirror()?.inputs.birthYear).toBe(1980); // the page's, not the held 1981
    const written: Array<number | undefined> = []; // the mirror's birth year at each write
    const onWrite = () => { written.push(mirror()?.inputs.birthYear); };
    window.addEventListener(MIRROR_CHANGED_EVENT, onWrite);
    try {
      reads.count = 0;
      type(q(view, '#heightCm'), '171');
      leave(q(view, '#heightCm'));
      await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
      await settle(800);
      // The height's save writes its saved profile (the page's), then the hold's one record read writes the applied one.
      expect(reads.count).toBe(1);
      expect(written).toEqual([1980, 1981]);
      expect(mirror()?.inputs).toMatchObject({ birthYear: 1981, heightCm: 171 });
      expect(calls('remote_change_applied')).toHaveLength(1);
      // Nothing held now: the next own save's read writes the record's profile, still 1981.
      await OWN_SAVES[2][1](view);
      await settle(50);
      expect(mirror()?.inputs.birthYear).toBe(1981);
    } finally {
      window.removeEventListener(MIRROR_CHANGED_EVENT, onWrite);
    }
  });

  it('US-34 AC10 (H16b): under a hold, an own save\'s read writes the medication and screening lists the page shows beside its profile; the hold\'s read writes the record\'s', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    const shown = mirrorContext();
    // Another device changes the birth year and adds a statin and a colonoscopy: all held behind the dirty profile.
    await anotherWriter(async () => {
      await saveChangedMeasurements({ birthYear: 1981 }, { birthYear: 1980 }, getShownErase());
      await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase());
      await saveScreening('colorectal_method', 'colonoscopy_10yr', getShownErase());
    });
    await settle(50);
    expect(field(view, 'birthYear')).toBe('1980');
    expect(q(view, '#statin-dose')).toBeNull(); // the page shows no statin
    await OWN_SAVES[1][1](view); // a correction's save and its values read, under the hold
    await settle(50);
    // One copy of what the page shows: its profile and its lists; only the corrected LDL moved.
    expect(mirror()?.medications).toEqual([]);
    expect(mirror()?.screenings).toEqual([]);
    expect(differ(shown, mirrorContext())).toEqual(['ldlC', 'measurementHistory']);
    // The hold ends at the next profile save: its record read writes the record's lists.
    type(q(view, '#heightCm'), '171');
    leave(q(view, '#heightCm'));
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800);
    expect(mirror()?.medications.map((m) => m.medicationKey)).toEqual(['statin']);
    expect(mirror()?.screenings.map((s) => s.screeningKey)).toEqual(['colorectal_method']);
    expect(calls('remote_change_applied')).toHaveLength(1);
  });

  // US-15 AC10: the mirror holds saved values only. Under a hold, a list edit whose save has not landed never reaches it.
  /** A statin on record at 20 mg; the page open with a dirty profile and another writer's birth year held. */
  async function heldWithStatin() {
    await recordWithLdl();
    await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase());
    await flushRoadmapStore();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    return view;
  }
  const mirrorStatin = () => mirror()?.medications.find((m) => m.medicationKey === 'statin')?.doseValue;
  /** The mirror's statin dose at each write from now on. */
  function statinWrites() {
    const doses: Array<number | null | undefined> = [];
    const onWrite = () => { doses.push(mirrorStatin()); };
    window.addEventListener(MIRROR_CHANGED_EVENT, onWrite);
    unmounts.push(() => window.removeEventListener(MIRROR_CHANGED_EVENT, onWrite));
    return doses;
  }
  /** The dose changed to 40, its save held on its way; then a correction's own save read, under the hold. */
  async function doseThenOwnSave(view: RenderResult) {
    let land!: (lands: boolean) => void;
    listSave.gate = new Promise<boolean>((r) => { land = r; });
    changeDose(view, /^Statin/i, '40');
    await OWN_SAVES[1][1](view);
    await settle(50);
    expect(field(view, 'birthYear')).toBe('1980'); // still held
    return land;
  }

  it('US-15 AC10, US-34 AC10 (H16b): under a hold, a dose changed and an own save read before its save lands: the mirror and the chats\' context keep the saved dose; the landed save then writes it', async () => {
    const view = await heldWithStatin();
    const shown = mirrorContext();
    const doses = statinWrites();
    const land = await doseThenOwnSave(view);
    expect(doses.length).toBeGreaterThan(0); // the own save's read wrote the mirror
    expect(doses).not.toContain(40);
    expect(mirrorStatin()).toBe(20);
    expect(differ(shown, mirrorContext())).toEqual(['ldlC', 'measurementHistory']); // no unsaved dose sent
    await act(async () => { land(true); });
    await settle(50);
    await act(async () => { await flushRoadmapStore(); });
    await waitFor(() => expect(mirrorStatin()).toBe(40)); // saved now: the list save's own copy writes it
  });

  it('US-15 AC10, US-34 AC10 (H16b): under a hold, a dose change whose save is refused never reaches the mirror', async () => {
    const view = await heldWithStatin();
    const doses = statinWrites();
    const land = await doseThenOwnSave(view);
    await act(async () => { land(false); });
    await settle(800);
    expect(doses.length).toBeGreaterThan(1); // the own save's read, and the refusal's copy of the saved lists
    expect(doses).not.toContain(40);
    expect(mirrorStatin()).toBe(20);
  });

  it('US-15 AC10, US-34 AC11: under a hold, a dose save lands while a screening answer is still on its way: the mirror takes the saved dose beside its own profile, never the answer', async () => {
    await recordWithLdl();
    await addMeasurement('weight', 70, '2026-09-01', getShownErase()); // with a weight, the page asks the screenings
    await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase());
    await flushRoadmapStore();
    const view = await open();
    let answerLands!: (lands: boolean) => void;
    listSave.screening = new Promise<boolean>((r) => { answerLands = r; });
    const sheet = openRecordSheet(view, /^Colorectal/i);
    fireEvent.change(q(view, '#colorectal-method')!, { target: { value: 'colonoscopy_10yr' } });
    fireEvent.click(sheet.getByText('Done'));
    await settle(300); // the answer's save is on its way, not landed
    await heightOnItsWay(view);
    await heldBirthYear(view);
    changeDose(view, /^Statin/i, '40');
    await settle(300); // the dose's save lands
    await act(async () => { await flushRoadmapStore(); });
    expect(mirrorStatin()).toBe(40); // saved: it reaches the mirror under the hold
    expect(mirror()?.screenings).toEqual([]); // the answer on its way does not
    expect(mirror()?.inputs.birthYear).toBe(1980); // the page's saved profile, not the held 1981 (AC9)
    expect(field(view, 'birthYear')).toBe('1980'); // still held
    await act(async () => { answerLands(true); });
    await settle(50);
    await act(async () => { await flushRoadmapStore(); });
    await waitFor(() => expect(mirror()?.screenings.map((s) => s.screeningKey)).toEqual(['colorectal_method'])); // saved now
    expect(mirrorStatin()).toBe(40);
  });

  // New in AC9: the mirror's sex. Pinned, unchanged: the page's own chat context (planInputs) and the banner (the form).
  it('US-34 AC9 (H15), US-16 AC2: under a hold, the mirror sends the sex the page shows; the proposal is checked against, and saved to, the profile on screen, as before', async () => {
    await recordWithLdl(); // female, 170 cm
    const view = await open();
    await heightOnItsWay(view);
    await anotherWriter(() => saveChangedMeasurements({ sex: 'male' }, { sex: 'female' }, getShownErase()));
    await settle(50);
    await OWN_SAVES[1][1](view); // an own save's read under the hold
    await settle(50);
    // Both chats send the sex the page shows, not the held one.
    expect(mirrorContext().sex).toBe('female');
    expect((chat.context!() as Record<string, unknown>).sex).toBe('female');
    // The reply proposes male and 175 cm: both differ from the page's profile, so both show (the held profile already says male).
    const edit = parseProposedEdit('propose_profile_edit', { sex: 'male', height: { value: 175, unit: 'cm' } })!;
    act(() => { chat.target!.take([edit], chat.target!.ask(), true); });
    expect(banner()!.textContent).toContain('Male (replaces Female), height 175 cm');
    fireEvent.click(Array.from(banner()!.querySelectorAll('button')).find((b) => b.textContent === 'Save')!);
    await waitFor(async () => expect((await recordOnDisk()).profile.heightCm).toBe(175), { timeout: 3000 });
    await settle(800);
    // The save wrote the page's profile with the proposal; the hold ended, and the record shows once.
    expect((await recordOnDisk()).profile).toMatchObject({ sex: 'male', heightCm: 175, birthYear: 1980 });
    expect(field(view, 'heightCm')).toBe('175');
    expect(mirror()?.inputs).toMatchObject({ sex: 'male', heightCm: 175 });
    expect(calls('remote_change_applied')).toHaveLength(1);
  });

  // US-34 AC8 (H14): the hold ends at the next profile save that settles, landed or refused.
  const heightOnDisk = async () => (await recordOnDisk()).profile.heightCm;
  const heightError = (view: RenderResult) => { field(view, 'heightCm'); return q(view, '#heightCm')!.getAttribute('aria-invalid'); };

  it('US-34 AC8 (H14): height 400 left and a birth month still saving, a remote birth year held; the height fixed and saved: the change shows once, the saved height kept', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    reads.count = 0;
    type(q(view, '#heightCm'), '171');
    leave(q(view, '#heightCm'));
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800);
    expect(field(view, 'heightCm')).toBe('171');
    expect(await heightOnDisk()).toBe(171);
    expect((await recordOnDisk()).profile.birthYear).toBe(1981);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });

  it('US-34 AC8 (H14): height 400 left and a birth month still saving, a remote birth year held; the next save refuses 450: the change shows once, and 450 stays with its error', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOnItsWay(view);
    await heldBirthYear(view);
    reads.count = 0;
    type(q(view, '#heightCm'), '450');
    leave(q(view, '#heightCm'));
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800); // the re-read's form schedules one more save, refused again: it reads nothing more
    expect(field(view, 'heightCm')).toBe('450');
    expect(heightError(view)).toBe('true');
    expect(await heightOnDisk()).toBe(170);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });

  it('US-34 AC8 (H14): a remote height held behind a valid birth year still saving; the year then typed out of range (198) and its save refused: the hold ends, the height shows once, 198 keeps its error', async () => {
    await recordWithLdl();
    const view = await open();
    refuse.gate = new Promise<void>(() => {}); // the year's save never lands: the saves after it go through
    field(view, 'birthYear');
    type(q(view, '#birthYear'), '1985');
    await settle(600); // on its way: the form holds 1985, the page has not heard it land
    reads.count = 0;
    await anotherWriter(() => saveChangedMeasurements({ heightCm: 175 }, { heightCm: 170 }, getShownErase()));
    await settle(50);
    expect(field(view, 'heightCm')).toBe('170'); // held behind the year
    expect(reads.count).toBe(0);
    type(q(view, '#birthYear'), '198');
    leave(q(view, '#birthYear'));
    await waitFor(() => expect(field(view, 'heightCm')).toBe('175'), { timeout: 3000 });
    await settle(800);
    expect(field(view, 'birthYear')).toBe('198');
    expect(q(view, '#birthYear')!.getAttribute('aria-invalid')).toBe('true');
    expect((await recordOnDisk()).profile).toMatchObject({ heightCm: 175, birthYear: 1985 });
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });

  it('US-34 AC8 (H14): a remote change while a height save is on its way is held, then shown once it lands, over the saved height', async () => {
    await recordWithLdl();
    const view = await open();
    let land!: () => void;
    refuse.gate = new Promise<void>((r) => { land = r; });
    type(q(view, '#heightCm'), '175');
    leave(q(view, '#heightCm'));
    await settle(600); // the save has started; the store holds 175, the page has not heard it land
    reads.count = 0;
    await anotherWriter(() => saveChangedMeasurements({ birthYear: 1981 }, { birthYear: 1980 }, getShownErase()));
    await settle(50);
    expect(field(view, 'birthYear')).toBe('1980'); // held
    expect(field(view, 'heightCm')).toBe('175');
    expect(reads.count).toBe(0);
    await act(async () => { land(); });
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800);
    expect(field(view, 'heightCm')).toBe('175');
    expect(await heightOnDisk()).toBe(175);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });

  // US-34 AC13: what a hold for a half-typed out-of-range value would have protected, and the apply keeps anyway.
  it('US-34 AC13 (H14): mid-typing "1" on the way to 170, a remote birth year applies at once; the height keeps its text, focus and caret, and the next keystrokes land and save', async () => {
    await recordWithLdl();
    const view = await open();
    field(view, 'heightCm');
    const height = q(view, '#heightCm') as HTMLInputElement;
    type(height, '1'); // focused, out of range, its save still waiting
    // The metric box is type=number: browsers give it no selection API (jsdom throws, as Chrome and WebKit do), so
    // its caret is the browser's own, kept while nothing writes the box's value. Record every write the page makes.
    const own = Object.getOwnPropertyDescriptor(height, 'value')!; // React's value tracker on the node
    const writes: unknown[] = [];
    Object.defineProperty(height, 'value', { configurable: true, get() { return own.get!.call(this); }, set(v) { writes.push(v); own.set!.call(this, v); } });
    reads.count = 0;
    refuse.calls = 0;
    await anotherWriter(() => saveChangedMeasurements({ birthYear: 1981 }, { birthYear: 1980 }, getShownErase()));
    await settle(50);
    // At once: shown before the height's 500 ms save has run (the only save so far is the other writer's).
    expect(refuse.calls).toBe(1);
    expect((q(view, '#birthYear') as HTMLInputElement).value).toBe('1981');
    Object.defineProperty(height, 'value', own);
    expect(writes).toEqual([]); // the apply never wrote the box: text and caret stand
    expect(reads.count).toBe(1);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(q(view, '#heightCm')).toBe(height); // the same field, not one drawn again
    expect(height.value).toBe('1');
    expect(document.activeElement).toBe(height);
    fireEvent.change(height, { target: { value: '17' } });
    fireEvent.change(height, { target: { value: '170' } });
    expect(height.value).toBe('170');
    fireEvent.change(height, { target: { value: '172' } });
    leave(height);
    await waitFor(async () => expect(await heightOnDisk()).toBe(172), { timeout: 3000 });
    expect(field(view, 'heightCm')).toBe('172');
    expect((await recordOnDisk()).profile.birthYear).toBe(1981);
    expect(calls('remote_change_applied')).toHaveLength(1);
  });

  // US-34 AC13 (H14 follow-up): a refused value is told apart from a half-typed one. Nothing typed is at risk.
  it('US-34 AC13 (H14): height 400 refused and left; a remote birth year then shows at once, with no further edit, and 400 stays with its error', async () => {
    await recordWithLdl();
    const view = await open();
    await heightOutOfRange(view);
    reads.count = 0;
    await anotherWriter(() => saveChangedMeasurements({ birthYear: 1981 }, { birthYear: 1980 }, getShownErase()));
    await waitFor(() => expect(field(view, 'birthYear')).toBe('1981'), { timeout: 3000 });
    await settle(800); // the re-read's form schedules one more save, refused again: it reads nothing more
    expect(field(view, 'heightCm')).toBe('400');
    expect(heightError(view)).toBe('true');
    expect(await heightOnDisk()).toBe(170);
    expect(calls('remote_change_applied')).toHaveLength(1);
    expect(reads.count).toBe(1);
  });
});

describe('US-34 AC4, US-16 AC2a (H52): a re-read inside a list save\'s 300 ms shows the change it waits to save', () => {
  /** The record's answer for one medication or screening key. */
  const recorded = async () => {
    const result = await loadLatestMeasurements();
    return {
      statin: result?.medications.find(m => m.medicationKey === 'statin')?.doseValue,
      colonoscopy: result?.screenings.find(s => s.screeningKey === 'colorectal_last_date')?.value,
    };
  };
  const select = (view: RenderResult, sel: string) => q(view, sel) as HTMLSelectElement;

  it('US-34 AC4, US-16 AC2a (H52): a medication changed, then another writer\'s change re-reads inside 300 ms; after the save lands, the screen shows the change and the record holds it', async () => {
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 80, '2026-09-01', getShownErase());
    await addMeasurement('ldl', 3, '2026-09-01', getShownErase());
    await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await waitFor(() => expect(recordButton(view, /^Statin/i)).toBeTruthy());
    changeDose(view, /^Statin/i, '40');
    await anotherWriter(() => addMeasurement('weight', 81, localToday(), getShownErase())); // inside the dose's 300 ms
    await waitFor(() => expect(calls('remote_change_applied')).toHaveLength(1));
    await settle(400);
    await act(async () => { await flushRoadmapStore(); });
    expect((await recorded()).statin).toBe(40);
    expect(recordButton(view, /^Statin/i)?.textContent).toContain('40 mg');
  });

  it('US-34 AC4, US-13 AC6 (mount 3a): through the shared Save, a letter\'s screening date written in its commit shows after the adapter\'s re-read', async () => {
    await saveChangedMeasurements({ sex: 'female', heightCm: 165, birthYear: 1960, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 70, '2026-09-01', getShownErase());
    await saveScreening('colorectal_method', 'colonoscopy_10yr', getShownErase());
    await saveScreening('colorectal_last_date', '2024-03', getShownErase());
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await waitFor(() => expect(recordButton(view, /^Colorectal/i)).toBeTruthy());
    openRecordSheet(view, /^Colorectal/i);
    await waitFor(() => expect(q(view, 'select#colorectal_last_date')).toBeTruthy());
    await waitFor(() => expect(upload.complete).toBeTruthy());
    // A read letter whose reader named a colonoscopy, dated by month: its box is ticked for a known age, and the shared
    // commit writes the date through `setScreening`, skipping the form's in-memory patch (useListSaves.ts:77).
    const now = new Date().toISOString();
    const letter: UploadFile = { id: 'f0', name: 'letter.pdf', bytes: 1, hash: 'hash-synthetic-letter', pages: { count: 1, truncated: false }, status: { s: 'read', choices: { ...NO_CHOICES, document: { result: 'normal' } }, extraction: {
      classification: 'clinic_letter', reportDate: null, values: [], additionalValues: [], unrecognized: [],
      document: { classification: 'clinic_letter', title: 'Synthetic colonoscopy', documentDate: '2025-06', contentMarkdown: 'Synthetic', metadata: { screeningType: 'colorectal', scanType: 'colonoscopy' } },
    } } };
    const saving: Extract<UploadState, { phase: 'saving' }> & { erase: string } = { phase: 'saving', platform: 'web', run: 1, files: [letter], started: now, firstRead: now, attempt: 1, erase: getShownErase() };
    let answer: Awaited<ReturnType<typeof sharedSave>> | undefined;
    await act(async () => { answer = await sharedSave({ uploadSave, uploadReview }, saving, emptyHeld(1), { age: 66, sex: 'female' }, upload.complete!); });
    expect(answer).toMatchObject({ type: 'saved', outcome: { documents: 1, screenings: 1 } });
    await settle(400);
    await act(async () => { await flushRoadmapStore(); });
    expect((await recorded()).colonoscopy).toBe('2025-06');
    expect(select(view, 'select#colorectal_last_date').value).toBe('2025-06');
  });

  // H102 (Option A, no gate): a list save does not wait for the load gate. A first read that fails
  // part-way has shown the record, and a list save is a keyed upsert that merges, so it saves.
  it('US-34 AC4 (H102): the first read fails part-way; a medication change still saves and shows', async () => {
    await saveChangedMeasurements({ sex: 'male', heightCm: 178, birthYear: 1980, birthMonth: 1 }, {}, getShownErase());
    await addMeasurement('weight', 80, '2026-09-01', getShownErase());
    await addMeasurement('ldl', 3, '2026-09-01', getShownErase());
    await saveMedication('statin', 'atorvastatin', 20, 'mg', getShownErase());
    await flushRoadmapStore();
    failMirror.next = true; // the first read throws after it has shown the record
    const view = render(<HealthTool />);
    await waitFor(() => expect(failMirror.threw).toBe(true));
    await waitFor(() => expect(recordButton(view, /^Statin/i)).toBeTruthy());
    await settle(50);
    changeDose(view, /^Statin/i, '40');
    await settle(400); // past the list save's 300 ms
    await act(async () => { await flushRoadmapStore(); });
    expect((await recorded()).statin).toBe(40);
    expect(recordButton(view, /^Statin/i)?.textContent).toContain('40 mg');
  });
});
