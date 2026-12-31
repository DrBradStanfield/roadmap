// @vitest-environment jsdom
/**
 * US-15 AC10: the blog chat bubble and the chatbot embed send the person's
 * saved profile and saved values — the same inputs their plan reads. A
 * returning user with a saved weight is not treated as empty.
 *
 * Both bundles read the widget's localStorage copy. For a returning user the
 * form fields are empty (their values are saved as measurements), so the copy's
 * `inputs` hold only the profile and the numbers sit in `previousMeasurements`.
 */
import { saveGuestMirror } from './testing/guest-mirror';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import type { Root } from 'react-dom/client';
import { buildChatContextJson, type ChatContextPayload } from '@roadmap/health-core/chat-context';
import type { ApiMeasurement, ApiMedication, ApiScreening } from '@roadmap/health-core/mappings';
import {
  clearLocalStorage, loadFromLocalStorage, loadGuestInputs, saveToLocalStorage, saveUnitPreference,
  MIRROR_CHANGED_EVENT, MIRROR_KEY,
} from './lib/storage';
import { initRoadmapStore } from './lib/roadmap-data';
import { LocalStorageAdapter } from './storage/local-storage-adapter';
import { writeMirror } from './lib/chat-mirror';
import { sendMessage } from './lib/chat-api';
import { useChatState } from './hooks/useChatState';

vi.mock('./lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('./lib/chat-api', () => ({
  sendMessage: vi.fn(async () => ({ result: { conversationId: 'c1', messageId: null, content: 'ok' }, error: null })),
  listConversations: vi.fn(), loadConversation: vi.fn(), deleteConversation: vi.fn(),
}));
vi.mock('./lib/chat-sync', () => ({
  postSync: vi.fn(), postInputSync: vi.fn(), subscribeSync: () => () => {}, generateInstanceId: () => 'test',
}));

// Each chat the bundle mounts, so a test can unmount it: a chat left mounted still hears the next test's saves.
const roots = vi.hoisted(() => [] as Root[]);
vi.mock('react-dom/client', async (real) => {
  const client = await real<typeof import('react-dom/client')>();
  return { ...client, createRoot: (...args: Parameters<typeof client.createRoot>) => { const root = client.createRoot(...args); roots.push(root); return root; } };
});

const captured: { embed?: Record<string, unknown>; section?: Record<string, unknown> } = {};
vi.mock('./components/ChatEmbed', () => ({
  ChatEmbed: (props: Record<string, unknown>) => { captured.embed = props; return null; },
}));
vi.mock('./components/ChatSection', () => ({
  ChatSection: (props: Record<string, unknown>) => { captured.section = props; return null; },
}));

const row = (metricType: string, value: number): ApiMeasurement => ({
  id: metricType, metricType, value, recordedAt: '2026-09-01T00:00:00Z', createdAt: '2026-09-01T00:00:00Z',
});

const PROFILE = { heightCm: 178, sex: 'male' as const, birthYear: 1970, birthMonth: 5, unitSystem: 'si' as const };
const SAVED = [row('weight', 82), row('ldl', 3.1)];

/** What HealthTool writes on load for a returning user: the record's profile
 *  as `inputs`, the newest saved row per metric beside it. */
function seedReturningUser() {
  saveGuestMirror(PROFILE, SAVED, [], []);
}

/** The context a chat surface would send now: it hands the chat a reader. */
const contextNow = (guestInputs: unknown) => (guestInputs as () => Record<string, unknown> | null)();

async function mountEntry(rootId: string, entry: () => Promise<unknown>) {
  const root = document.createElement('div');
  root.id = rootId;
  document.body.appendChild(root);
  await act(async () => { await entry(); });
  // The bundle's entry loads the chat's code at once on a page with the panel (US-15 AC98).
  if (rootId === 'health-chatbot-embed-root') await waitFor(() => expect(captured.embed).toBeDefined(), { timeout: 20_000 });
}

beforeEach(() => {
  localStorage.clear();
  document.body.innerHTML = '';
  delete captured.embed;
  delete captured.section;
  vi.resetModules();
});
afterEach(() => { act(() => { for (const root of roots.splice(0)) root.unmount(); }); });

describe('US-15 AC10: the chat reads the inputs the plan reads', () => {
  it('US-15 AC10: loadGuestInputs fills the empty fields from the saved values', () => {
    seedReturningUser();
    expect(loadGuestInputs()).toMatchObject({ ...PROFILE, weightKg: 82, ldlC: 3.1, medications: [], screenings: [] });
  });

  it('US-15 AC10: the bubble and the embed send what the widget sends: the unit system and the dated values', () => {
    saveGuestMirror({ ...PROFILE, unitSystem: 'conventional' }, SAVED, [], []);
    expect(loadGuestInputs()).toMatchObject({
      unitSystem: 'conventional',
      measurementHistory: { weight: [{ date: '2026-09-01', value: 82 }], ldl: [{ date: '2026-09-01', value: 3.1 }] },
    });
  });

  it('US-15 AC10: with no unit system saved, the bubble and the embed send the one the widget detects', () => {
    // A US visitor: US English in a US time zone. Nothing saved a preference.
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-US');
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
      .mockReturnValue({ timeZone: 'America/New_York' } as Intl.ResolvedDateTimeFormatOptions);
    try {
      saveGuestMirror({ heightCm: 178, sex: 'male' }, SAVED, [], []);
      expect(loadGuestInputs()?.unitSystem).toBe('conventional');
      // A saved preference wins over the detected one, as in the widget.
      saveUnitPreference('si');
      expect(loadGuestInputs()?.unitSystem).toBe('si');
    } finally {
      vi.resetAllMocks();
      vi.restoreAllMocks();
    }
  });

  it('US-15 AC111: the bubble and the embed send the units chosen on the tool\'s rows; a damaged store sends none', () => {
    saveGuestMirror({ ...PROFILE, unitSystem: 'conventional' }, SAVED, [], []);
    const said = () => { const c = JSON.parse(buildChatContextJson(loadGuestInputs()!)!); return [`${c.latestValues.weight} ${c.units.weight}`, `${c.latestValues.ldlC} ${c.units.ldlC}`]; };
    saveUnitPreference('conventional');
    localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify({ ldlC: 'si' }));
    expect(said()).toEqual(['181 lbs', '3.1 mmol/L']);
    for (const damaged of ['null', '"metric"', '[1]', '{']) {
      localStorage.setItem('health_roadmap_unit_overrides', damaged);
      expect(said()).toEqual(['181 lbs', '120 mg/dL']);
    }
  });

  it('US-15 AC10: a longitudinal value in the mirror\'s inputs (a stale form value an older bundle wrote) never outranks the saved one', () => {
    saveGuestMirror({ ...PROFILE, weightKg: 80, ldlC: 5 }, SAVED, [], []);
    expect(loadGuestInputs()).toMatchObject({ weightKg: 82, ldlC: 3.1 });
    expect(loadFromLocalStorage()?.inputs).toEqual(PROFILE);
    // With nothing saved, the stale value is not sent at all.
    saveGuestMirror({ ...PROFILE, weightKg: 80 }, [], [], []);
    expect(loadGuestInputs()?.weightKg).toBeUndefined();
  });

  it('US-15 AC10: saved values with no profile are not treated as empty', () => {
    saveGuestMirror({}, SAVED, [], []);
    expect(loadGuestInputs()).toMatchObject({ weightKg: 82, ldlC: 3.1 });
  });

  it('US-15 AC10: the chatbot embed sends the saved values and is not muted for a returning user', async () => {
    seedReturningUser();
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(captured.embed?.muted).toBe(false);
    expect(contextNow(captured.embed?.guestInputs)).toMatchObject({ weightKg: 82, ldlC: 3.1 });
  });

  // US-62 AC13: a saved blood test opens the whole form, but the embed, like
  // the widget's chat, waits for all four answers: height, weight, sex, birth.
  it('US-15 AC10: the chatbot embed stays muted for a user whose only saved values are blood tests, until the weight is saved', async () => {
    saveGuestMirror(PROFILE, [row('ldl', 3.1)], [], []);
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(captured.embed?.muted).toBe(true);
    act(() => saveGuestMirror(PROFILE, [row('ldl', 3.1), row('weight', 82)], [], []));
    expect(captured.embed?.muted).toBe(false);
  });

  it('US-15 AC10 (US-62 AC13): the chatbot embed stays muted until the birth month and year are saved', async () => {
    saveGuestMirror({ heightCm: 178, sex: 'male' }, [row('weight', 82)], [], []);
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(captured.embed?.muted).toBe(true);
    act(() => saveGuestMirror({ heightCm: 178, sex: 'male', birthYear: 1970, birthMonth: 5 }, [row('weight', 82)], [], []));
    expect(captured.embed?.muted).toBe(false);
  });

  it('US-15 AC10: the chatbot embed sends the values saved after the page loaded', async () => {
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    seedReturningUser(); // the widget on the same page saves after the embed mounted
    expect(contextNow(captured.embed?.guestInputs)).toMatchObject({ weightKg: 82, ldlC: 3.1 });
  });

  it('US-15 AC10: the chat reads a context reader when the message is sent, not when it mounts', async () => {
    let context: ChatContextPayload | null = null;
    const { result } = renderHook(() => useChatState({ isLoggedIn: false, guestInputs: () => context }));
    context = { weightKg: 82, unitSystem: 'si', medications: [], screenings: [] };
    act(() => result.current.actions.handleInputChange('What does my weight mean?'));
    await act(async () => { await result.current.actions.handleSend(); });
    expect(vi.mocked(sendMessage)).toHaveBeenCalledWith('What does my weight mean?', null, context, [], expect.any(Function), false, expect.stringMatching(/^assistant-/), expect.any(Function), null);
  });

  it('US-15 AC10: the blog chat bubble sends the saved values', async () => {
    seedReturningUser();
    await mountEntry('health-chat-root', () => import('./chat-loader'));
    await act(async () => { (document.querySelector('.chat-fab') as HTMLButtonElement).click(); });
    await waitFor(() => expect(captured.section).toBeDefined(), { timeout: 20_000 }); // the chat's code loads on the press (US-15 AC98)
    expect(contextNow(captured.section?.guestInputs)).toMatchObject({ weightKg: 82, ldlC: 3.1 });
  });

  it('US-15 AC10: the blog chat bubble sends the values saved after the page loaded', async () => {
    await mountEntry('health-chat-root', () => import('./chat-loader'));
    seedReturningUser(); // another tab saves after the bubble mounted
    await act(async () => { (document.querySelector('.chat-fab') as HTMLButtonElement).click(); });
    await waitFor(() => expect(captured.section).toBeDefined(), { timeout: 20_000 }); // the chat's code loads on the press (US-15 AC98)
    expect(contextNow(captured.section?.guestInputs)).toMatchObject({ weightKg: 82, ldlC: 3.1 });
  });
});

describe('US-15 AC10: the mirror has one meaning and one signal', () => {
  const STATIN: ApiMedication = {
    id: 'm1', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', updatedAt: '2026-09-01T00:00:00Z',
  };
  const COLONOSCOPY: ApiScreening = { id: 's1', screeningKey: 'colorectal_method', value: 'colonoscopy_10yr', updatedAt: '2026-09-01T00:00:00Z' };

  it('US-34 AC10, US-15 AC10: the storefront bubble reads only the chosen record at send time', async () => {
    const guest = await import('./lib/storage');
    const { noteClearedFor } = guest;
    const { CLEARED_ERASE_KEY } = await import('./lib/browser-keys');
    const { writeMirror: guestSave, NO_RECORD } = await import('./lib/chat-mirror');
    const { LocalStorageAdapter } = await import('./storage/local-storage-adapter');
    await (await import('./lib/roadmap-data')).initRoadmapStore(new LocalStorageAdapter());
    guestSave({ ...NO_RECORD, profile: PROFILE, screenings: [COLONOSCOPY] });
    vi.resetModules();
    const { siteChat } = await import('./site-chat');
    siteChat(document.createElement('div'), vi.fn()).open();
    const read = () => contextNow(captured.section?.guestInputs);
    expect(read()).toMatchObject({ heightCm: 178, screenings: [{ screeningKey: COLONOSCOPY.screeningKey }] });

    localStorage.setItem(guest.BACKEND_KEY, 'memory');
    noteClearedFor('memory', '[0,null]');
    expect(read()).toBeNull();
    vi.resetModules();
    const { MemoryAdapter, MemoryCloud } = await import('@roadmap/health-core/memory-adapter');
    await (await import('./lib/roadmap-data')).initRoadmapStore(new MemoryAdapter(new MemoryCloud()));
    const { writeMirror: cloudSave } = await import('./lib/chat-mirror');
    cloudSave({ ...NO_RECORD, profile: { ...PROFILE, heightCm: 165 }, medications: [STATIN] });
    guestSave({ profile: { ...PROFILE, heightCm: 180 } });
    expect(read()).toMatchObject({ heightCm: 165, medications: [{ medicationKey: STATIN.medicationKey }], screenings: [] });

    noteClearedFor('memory', '[1,null]');
    cloudSave({ profile: PROFILE });
    expect(read()).toBeNull();
    localStorage.removeItem(guest.BACKEND_KEY);
    noteClearedFor('local', '[0,null]');
    guestSave({ profile: { ...PROFILE, heightCm: 181 } });
    expect(read()).toMatchObject({ heightCm: 181, medications: [], screenings: [{ screeningKey: COLONOSCOPY.screeningKey }] });
    const snapshot = localStorage.getItem(MIRROR_KEY)!;
    localStorage.setItem(MIRROR_KEY, JSON.stringify({ inputs: PROFILE }));
    expect(read()).toBeNull();
    localStorage.setItem(MIRROR_KEY, snapshot);
    localStorage.removeItem(CLEARED_ERASE_KEY);
    expect(read()).toBeNull();
    noteClearedFor('local', '[0,null]');
    localStorage.setItem('health_roadmap_log_off_id', 'next');
    expect(read()).toBeNull();
    vi.resetModules();
    const fresh = await import('./site-chat');
    fresh.siteChat(document.createElement('div'), vi.fn()).open();
    expect(read()).toBeNull();
  });

  it('US-15 AC10: a write under a later erase than the one kept as cleared removes the shared copy', () => {
    saveGuestMirror(PROFILE, SAVED, [STATIN], []);
    expect(loadGuestInputs()).toMatchObject({ weightKg: 82 });
    const seen = vi.fn();
    window.addEventListener(MIRROR_CHANGED_EVENT, seen);
    try {
      // The kept erase did not advance to [1,null]: the copy written under [0,null] must not stay readable.
      saveToLocalStorage('[1,null]', { inputs: PROFILE, previousMeasurements: [], medications: [], screenings: [], labEgfr: null, psa: null });
      expect(localStorage.getItem(MIRROR_KEY)).toBeNull();
      expect(loadGuestInputs()).toBeNull();
      expect(seen).toHaveBeenCalledTimes(1);
      // An earlier erase than the kept one leaves the shared copy alone.
      saveGuestMirror(PROFILE, SAVED, [STATIN], []);
      saveToLocalStorage('[-1,null]', { inputs: {}, previousMeasurements: [], medications: [], screenings: [], labEgfr: null, psa: null });
      expect(loadGuestInputs()).toMatchObject({ weightKg: 82 });
    } finally {
      window.removeEventListener(MIRROR_CHANGED_EVENT, seen);
    }
  });

  it('US-15 AC10: every write to the mirror tells an embed on the page', async () => {
    await initRoadmapStore(new LocalStorageAdapter());
    const seen = vi.fn();
    window.addEventListener(MIRROR_CHANGED_EVENT, seen);
    try {
      saveGuestMirror(PROFILE, SAVED, [], []);
      writeMirror({ medications: [STATIN] });
      expect(seen).toHaveBeenCalledTimes(2);
    } finally {
      window.removeEventListener(MIRROR_CHANGED_EVENT, seen);
    }
  });

  // The values and their derived fields come from the store at each write (US-34 AC11, lib/chat-mirror.test.ts).
  it('US-15 AC10: a medication or screening write replaces its own list and keeps the saved profile', async () => {
    await initRoadmapStore(new LocalStorageAdapter());
    seedReturningUser();
    writeMirror({ medications: [STATIN] });
    writeMirror({ screenings: [COLONOSCOPY] });
    expect(loadFromLocalStorage()).toMatchObject({
      inputs: PROFILE, medications: [STATIN], screenings: [COLONOSCOPY],
    });
  });

  it('US-11: an erase tells an embed on the page, which mutes', async () => {
    seedReturningUser();
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(captured.embed?.muted).toBe(false);
    act(() => clearLocalStorage());
    expect(captured.embed?.muted).toBe(true);
    expect(contextNow(captured.embed?.guestInputs)).toBeNull();
  });

  it('US-15 AC10: the bubble and the embed POST no row id, update time or lamport clock', async () => {
    // The mirror holds the store's rows as they are, bookkeeping included.
    saveGuestMirror(PROFILE, SAVED, [{ ...STATIN, id: 'row-7f3a', lamport: 42 } as ApiMedication],
      [{ ...COLONOSCOPY, id: 'row-9c1e', lamport: 43 } as ApiScreening]);
    const real = await vi.importActual<typeof import('./lib/chat-api')>('./lib/chat-api');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ conversationId: 'c1', content: 'ok' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    );
    try {
      await real.sendMessage('hi', null, loadGuestInputs());
      const body = String(fetchSpy.mock.calls[0][1]?.body);
      const { guestInputs } = JSON.parse(body);
      expect(guestInputs.medications).toEqual([{ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10 }]);
      expect(guestInputs.screenings).toEqual([{ screeningKey: 'colorectal_method', value: 'colonoscopy_10yr' }]);
      for (const leak of ['row-7f3a', 'row-9c1e', '"id"', 'updatedAt', 'lamport', 'createdAt', 'recordedAt', 'T00:00:00', 'doseUnit']) {
        expect(body).not.toContain(leak);
      }
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('US-15 AC10: the chatbot embed hears another tab write the mirror, and no other key', async () => {
    seedReturningUser();
    const snapshot = localStorage.getItem(MIRROR_KEY)!;
    localStorage.removeItem(MIRROR_KEY);
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(captured.embed?.muted).toBe(true);
    // Another tab saved: the value lands, then the browser tells this tab.
    localStorage.setItem(MIRROR_KEY, snapshot);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'some_other_key' })); });
    expect(captured.embed?.muted).toBe(true);
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: MIRROR_KEY })); });
    expect(captured.embed?.muted).toBe(false);
  });
});

describe('US-07 AC7: every chat reads the saved lab eGFR the plan reads', () => {
  const LAB = { labEgfr: 40, labEgfrDate: '2026-09-01' };
  /** Ruth-shaped: a misread creatinine (a urine ratio) saved on the lab eGFR's day. */
  const seedRuth = () => saveGuestMirror(PROFILE, [...SAVED, row('creatinine', 15)], [], [], LAB);
  const eGFR = (payload: ChatContextPayload | null) => JSON.parse(buildChatContextJson(payload!)!).derivedValues.eGFR;

  it('US-07 AC7: loadGuestInputs reads the lab eGFR on the creatinine\'s day', () => {
    seedRuth();
    expect(loadGuestInputs()).toMatchObject(LAB);
    expect(eGFR(loadGuestInputs())).toBe(40);
  });

  it('US-07 AC7: a saved creatinine from a later day outdates the lab eGFR', () => {
    saveGuestMirror(PROFILE, [...SAVED, row('creatinine', 80)], [], [], { labEgfr: 40, labEgfrDate: '2026-07-01' });
    expect(loadGuestInputs()).not.toHaveProperty('labEgfr');
    expect(eGFR(loadGuestInputs())).toBeGreaterThan(80);
  });

  it('US-07 AC7: the chatbot embed and the blog chat bubble send the lab eGFR', async () => {
    seedRuth();
    await mountEntry('health-chatbot-embed-root', () => import('./chat-loader'));
    expect(eGFR(contextNow(captured.embed?.guestInputs) as ChatContextPayload)).toBe(40);
    vi.resetModules(); // a later bubble root, as a page whose entry runs again finds it
    await mountEntry('health-chat-root', () => import('./chat-loader'));
    await act(async () => { (document.querySelector('.chat-fab') as HTMLButtonElement).click(); });
    await waitFor(() => expect(captured.section).toBeDefined(), { timeout: 20_000 }); // the chat's code loads on the press (US-15 AC98)
    expect(eGFR(contextNow(captured.section?.guestInputs) as ChatContextPayload)).toBe(40);
  });

  // Every write works the lab eGFR out again from the store's lab rows (US-34 AC11, lib/chat-mirror.test.ts).
  it('US-07 AC7: the mirror keeps the lab eGFR, and drops one the schema refuses', () => {
    seedRuth();
    expect(loadFromLocalStorage()?.labEgfr).toEqual(LAB);
    saveGuestMirror(PROFILE, SAVED, [], [], { labEgfr:5000, labEgfrDate: '2026-09-01' });
    expect(loadFromLocalStorage()?.labEgfr).toBeNull();
    saveGuestMirror(PROFILE, SAVED, [], [], { labEgfr:40, labEgfrDate: 'soon' });
    expect(loadFromLocalStorage()?.labEgfr).toBeNull();
  });
});
