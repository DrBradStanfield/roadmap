/**
 * US-17 — default-on email reminders (Brad's 2026-08-11 decision: opt-OUT, not
 * opt-in). These tests pin what makes an opt-out model safe rather than merely
 * aggressive:
 *
 *  AC1  connecting a cloud enrols you with no user action at all;
 *  AC7  no storage credential ever leaves the browser: Google sends a signed
 *       ID token (it grants nothing), Dropbox and GitHub send the ADDRESS;
 *  AC8  an already-enrolled address gets no token back and writes nothing;
 *  AC1  enrolment is silent — a provider with no email to give must fail
 *       quietly, not throw, and the manual path asks for one instead;
 *  AC4  an opt-out already in the file is never overridden (the 2026-08-07
 *       incident was exactly this: an off switch that came back on);
 *  AC6  a user with no cloud (local / WebDAV) is never enrolled;
 *  AC1b erasing your data deletes the server row too — the token that
 *       authorises that delete dies with the file, so it must run first.
 *
 * Plus the kill-criterion instrumentation: an enrolment is counted by the
 * SERVER (never here), and an opt-out is counted only once the server
 * confirms it — otherwise the optout:optin ratio US-17 is judged on is a lie.
 *
 * The adapters are mocked: storage/drive-reminder-identity.test.ts pins that
 * the real Drive adapter opens no popup.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { FileReminderOptIn } from '@roadmap/health-core/roadmap-file';
import * as reminders from './reminders';

const flags = vi.hoisted(() => ({ shopifySurface: true }));
vi.mock('../src/lib/build-flags', () => ({ LOCAL_FIRST: true, get SHOPIFY_SURFACE() { return flags.shopifySurface; } }));

type FetchMock = ReturnType<typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

const getReminderOptIn = vi.fn<() => FileReminderOptIn | undefined>(() => undefined);
const setReminderOptIn = vi.fn<(fields: Omit<FileReminderOptIn, 'updatedAt' | 'lamport'>, erase?: string) => boolean>(() => true);
const getShownErase = vi.fn(() => '[0,null]');
const getEraseIdentity = vi.fn(() => '[0,null]');
const stillShown = vi.fn((_asked: string) => true);
const flushRoadmapStore = vi.fn(async () => {});
const computeCurrentReminderSchedule = vi.fn(() => [
  { category: 'blood_test_lipids', group: 'blood_test', label: 'Lipid panel blood test', dueAt: '2027-05-12' },
]);
const trackProductEvent = vi.fn();
const isKnownMinorNow = vi.fn(() => false);
const getReminderIdToken = vi.fn<() => Promise<string | null>>(async () => 'signed-id-token');
const driveAccountEmail = vi.fn<() => string | null>(() => null);
const githubAccountEmail = vi.fn<() => Promise<string | null>>(async () => 'gh@example.com');

vi.mock('../src/lib/roadmap-data', () => ({
  getReminderOptIn: () => getReminderOptIn(),
  getEraseObserved: () => undefined, getLandedReminder: () => undefined,
  // Each row of an edit, as the one-row writer saw it (US-17 AC19); the edit is refused if any row is.
  setReminderRows: (rows: Parameters<typeof setReminderOptIn>[0][], erase?: string) => rows.map((row) => setReminderOptIn(row, erase)).every(Boolean),
  getShownErase: () => getShownErase(),
  getEraseIdentity: () => getEraseIdentity(),
  stillShown: (asked: string) => stillShown(asked),
  flushRoadmapStore: () => flushRoadmapStore(),
  computeCurrentReminderSchedule: () => computeCurrentReminderSchedule(),
  isKnownMinorNow: () => isKnownMinorNow(),
  getBackendKind: () => 'cloud', // a page on its chosen cloud (US-11 AC20)
}));

vi.mock('../src/lib/server-api', () => ({ trackProductEvent: (...a: unknown[]) => trackProductEvent(...a) }));
const captureException = vi.fn();
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: (...a: unknown[]) => captureException(...a) } }));
vi.mock('./google-config', () => ({ googleDriveConfig: () => ({}) }));
vi.mock('./dropbox-config', () => ({ dropboxConfig: () => ({}) }));

vi.mock('../src/storage', () => ({
  GoogleDriveAdapter: class {
    getReminderIdToken() { return getReminderIdToken(); }
    accountEmail() { return driveAccountEmail(); }
  },
  DropboxAdapter: class {
    async accountEmail() { return 'dbx@example.com'; }
  },
  GitHubAdapter: class {
    accountEmail() { return githubAccountEmail(); }
  },
}));

const ACTIVE: FileReminderOptIn = {
  status: 'active', token: 'cap-token', email: 'user@example.com',
  provider: 'google-drive', updatedAt: '2026-08-01T00:00:00.000Z', lamport: 3,
};

/** Minimal Storage stand-in — the enrolment guards use both web storages. */
function makeStorage(): Storage {
  const s = new Map<string, string>();
  return {
    getItem: (k: string) => s.get(k) ?? null,
    setItem: (k: string, v: string) => void s.set(k, v),
    removeItem: (k: string) => void s.delete(k),
    clear: () => s.clear(),
    key: (i: number) => [...s.keys()][i] ?? null,
    get length() { return s.size; },
  } as unknown as Storage;
}

/** Where the window's listeners live: dispatchEvent stays a spy, so remoteChanged() fires them. */
let windowEvents = new EventTarget();
function stubBrowser(): void {
  vi.stubGlobal('localStorage', makeStorage());
  vi.stubGlobal('sessionStorage', makeStorage());
  windowEvents = new EventTarget();
  vi.stubGlobal('window', {
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(windowEvents.addEventListener.bind(windowEvents)),
    removeEventListener: vi.fn(windowEvents.removeEventListener.bind(windowEvents)),
  });
}

function mockFetchOk(body: unknown = { token: 'new-cap-token', email: 'user@example.com' }): FetchMock {
  const f = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal('fetch', f);
  return f;
}

/** Parsed POST body of the nth fetch call (the protocol is text/plain JSON). */
function postedBody(f: FetchMock, n = 0): Record<string, unknown> {
  return JSON.parse((f.mock.calls[n][1] as RequestInit).body as string);
}

/** A fresh page under a chosen build surface: the module is imported once, the Shopify gate read
 *  through a getter, and its one page-lifetime state (the switch hold) cleared on each call. */
async function loadReminders(shopifySurface = true) {
  flags.shopifySurface = shopifySurface;
  reminders.resetSwitchHoldForTests();
  return reminders;
}

beforeEach(() => {
  vi.clearAllMocks();
  getReminderOptIn.mockReturnValue(undefined);
  getShownErase.mockReturnValue('[0,null]');
  getEraseIdentity.mockReturnValue('[0,null]');
  stillShown.mockReturnValue(true);
  getReminderOptIn.mockReset().mockReturnValue(undefined);
  setReminderOptIn.mockImplementation(() => true);
  isKnownMinorNow.mockReturnValue(false);
  getReminderIdToken.mockResolvedValue('signed-id-token');
  driveAccountEmail.mockReturnValue(null);
  githubAccountEmail.mockResolvedValue('gh@example.com');
  stubBrowser();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('../src/lib/build-flags');
});

describe('US-17 AC1/AC7 — a cloud connect enrols you, with no user action and no credential', () => {
  it('Google posts the signed ID token (grants nothing) and the client-computed schedule', async () => {
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('google-drive');

    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe('https://health-tool-app.fly.dev/api/reminders-v2'); // Brad's server, fixed (W2-16)
    const body = postedBody(f);
    expect(body.op).toBe('optin');
    expect(body.provider).toBe('google-drive');
    expect(body.idToken).toBe('signed-id-token');
    expect(body.schedule).toHaveLength(1);
    expect(body).not.toHaveProperty('accessToken');
  });

  it('saves the returned capability token as active and flushes it to the cloud file', async () => {
    mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('google-drive');

    expect(setReminderOptIn).toHaveBeenCalledWith({
      status: 'active', token: 'new-cap-token', email: 'user@example.com', provider: 'google-drive',
    }, '[0,null]');
    expect(flushRoadmapStore).toHaveBeenCalledTimes(1);
  });

  // US-16 AC2a (adversary R2): the record was erased under the page and
  // refuses the token. The new row must not outlive that erase.
  it('a token the record refuses is cancelled on the server, and the enrolment fails', async () => {
    const f = mockFetchOk();
    setReminderOptIn.mockReturnValueOnce(false);
    const { optInToReminders } = await loadReminders();
    await expect(optInToReminders('google-drive')).rejects.toThrow(/superseded/);
    expect(postedBody(f, 1)).toEqual({ op: 'cancel', token: 'new-cap-token', idToken: 'signed-id-token' });
    expect(flushRoadmapStore).not.toHaveBeenCalled();
  });

  // Codex R1: the enrolment is stamped as it begins. Its reply lands after the
  // record was erased and the page showed it: the store, at the new erase,
  // refuses the old stamp, so reminders stay off and the new row is cancelled.
  it('a reply that lands after an erase the page has shown is refused by its stamp, and its row cancelled', async () => {
    let release!: () => void;
    const answered = new Promise<void>((r) => { release = r; });
    const f = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async (_input, init) => {
      if (JSON.parse(init!.body as string).op === 'optin') await answered;
      return new Response(JSON.stringify({ token: 'new-cap-token', email: 'user@example.com' }), { status: 200 });
    });
    vi.stubGlobal('fetch', f);
    getShownErase.mockReturnValue('[0,null]');
    setReminderOptIn.mockImplementation((_fields, erase) => erase === '[1,"2026-10-21T00:00:00.000Z"]');
    const { optInToReminders } = await loadReminders();
    const pending = optInToReminders('google-drive');
    getShownErase.mockReturnValue('[1,"2026-10-21T00:00:00.000Z"]'); // erased, and the page caught up
    release();
    await expect(pending).rejects.toThrow(/superseded/);
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ token: 'new-cap-token' }), '[0,null]');
    expect(postedBody(f, 1)).toEqual({ op: 'cancel', token: 'new-cap-token', idToken: 'signed-id-token' });
    expect(flushRoadmapStore).not.toHaveBeenCalled();
  });

  // Adversary R1: Google's lane hands back the token the file already holds.
  // A refusal must never cancel the user's own live row, nor drop its marker.
  it('a refused reply carrying the token the file already holds active cancels nothing', async () => {
    const f = mockFetchOk({ token: 'cap-token', email: 'user@example.com' });
    getReminderOptIn.mockReturnValue(ACTIVE);
    localStorage.setItem('hr_reminders_switch_cancelled', 'cap-token');
    setReminderOptIn.mockReturnValueOnce(false);
    const { optInToReminders } = await loadReminders();
    await expect(optInToReminders('google-drive')).rejects.toThrow(/superseded/);
    expect(f.mock.calls.map((_, n) => postedBody(f, n).op)).toEqual(['optin']);
    expect(localStorage.getItem('hr_reminders_switch_cancelled')).toBe('cap-token');
  });

  // I3 (review R3): the cleanup decides after the proof resolves, from the rows standing then.
  it('a refused reply whose token the tab takes in active while the proof is fetched cancels nothing', async () => {
    const f = mockFetchOk({ token: 'new-cap-token', email: 'user@example.com' });
    getReminderOptIn.mockReturnValue(undefined);
    setReminderOptIn.mockReturnValueOnce(false);
    getReminderIdToken.mockResolvedValueOnce('signed-id-token').mockImplementationOnce(async () => {
      getReminderOptIn.mockReturnValue({ ...ACTIVE, token: 'new-cap-token' }); // a verified re-enrolment, taken in
      return 'signed-id-token';
    });
    const { optInToReminders } = await loadReminders();
    await expect(optInToReminders('google-drive')).rejects.toThrow(/superseded/);
    expect(f.mock.calls.map((_, n) => postedBody(f, n).op)).toEqual(['optin']);
  });

  it('never counts the enrolment here — the server counts it when the row lands', async () => {
    mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('google-drive');
    expect(trackProductEvent).not.toHaveBeenCalled();
  });

  it('US-18 AC10: only a sign-in started in the picker joins the newsletter, once, and only for the provider picked', async () => {
    const f = mockFetchOk({ refreshed: true, email: 'dbx@example.com' });
    const { autoEnrolReminders } = await loadReminders();
    const shownAt = async (marker: string | null) => {
      if (marker) sessionStorage.setItem('hr_newsletter_shown', marker);
      await autoEnrolReminders('dropbox');
      return postedBody(f, f.mock.calls.length - 1).newsletterShown;
    };
    expect(await shownAt(null)).toBeUndefined();
    expect(await shownAt('google-drive')).toBeUndefined();
    expect(await shownAt('dropbox')).toBe(true);
    expect(await shownAt(null)).toBeUndefined();
  });

  it('Dropbox and GitHub post the ADDRESS the browser read — never a token, never a PAT', async () => {
    const f = mockFetchOk({ token: 'new-cap-token', email: 'dbx@example.com' });
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');
    expect(postedBody(f)).toMatchObject({ op: 'optin', provider: 'dropbox', email: 'dbx@example.com' });
    expect(JSON.stringify(postedBody(f))).not.toMatch(/accessToken|token/);

    getReminderOptIn.mockReturnValue(undefined);
    const g = mockFetchOk({ token: 'new-cap-token', email: 'gh@example.com' });
    await autoEnrolReminders('github');
    expect(postedBody(g)).toMatchObject({ provider: 'github', email: 'gh@example.com' });
    expect(JSON.stringify(postedBody(g))).not.toMatch(/accessToken|token/);
  });

  it("Google without a fresh ID token falls back to the remembered address as provider 'typed' — never a popup token, never the verified lane", async () => {
    getReminderIdToken.mockResolvedValue(null);
    driveAccountEmail.mockReturnValue('user@example.com');
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('google-drive');

    expect(postedBody(f)).toMatchObject({ provider: 'typed', email: 'user@example.com' });
    expect(postedBody(f)).not.toHaveProperty('idToken');
  });

  it('a TRANSIENT Google refresh failure is not "no email": no block, retried next visit', async () => {
    getReminderIdToken.mockRejectedValue(new Error('refresh endpoint down'));
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('google-drive');
    await autoEnrolReminders('google-drive');

    expect(f).not.toHaveBeenCalled();
    expect(getReminderIdToken).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('hr_reminders_autoenrol_blocked')).toBeNull();
  });

  it('a fresh connect lifts the "no email" block so auto-enrolment asks again', async () => {
    githubAccountEmail.mockResolvedValue(null);
    const f = mockFetchOk();
    const { autoEnrolReminders, clearAutoEnrolBlock } = await loadReminders();

    await autoEnrolReminders('github');
    expect(localStorage.getItem('hr_reminders_autoenrol_blocked')).toBe('1');
    clearAutoEnrolBlock();
    githubAccountEmail.mockResolvedValue('gh@example.com');
    await autoEnrolReminders('github');

    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('US-17 AC8 — an already-enrolled address gets no token and writes nothing', () => {
  it('auto-enrol: the server refreshed the schedule; no file write, no notice, retried next visit', async () => {
    const f = mockFetchOk({ refreshed: true, email: 'dbx@example.com' });
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');
    await autoEnrolReminders('dropbox');

    expect(f).toHaveBeenCalledTimes(2);
    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('hr_reminders_notice')).toBeNull();
  });

  it('manual: reports refreshed so the control can say so instead of showing "on" without a token', async () => {
    mockFetchOk({ refreshed: true, email: 'dbx@example.com' });
    const { optInToReminders } = await loadReminders();

    await expect(optInToReminders('dropbox')).resolves.toEqual({ email: 'dbx@example.com', refreshed: true });
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });
});

describe('US-17 AC1 — auto-enrolment is silent: no error, no retry storm; the manual path asks for an address', () => {
  it('does nothing at all when the provider has no email to give — and stops asking (the answer will not change)', async () => {
    githubAccountEmail.mockResolvedValue(null);
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await expect(autoEnrolReminders('github')).resolves.toBeUndefined();
    await autoEnrolReminders('github');

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(githubAccountEmail).toHaveBeenCalledTimes(1); // blocked after the first null
  });

  it('a TRANSIENT provider failure is not a block — retried next visit', async () => {
    githubAccountEmail.mockRejectedValue(new Error('network'));
    mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('github');
    await autoEnrolReminders('github');

    expect(githubAccountEmail).toHaveBeenCalledTimes(2);
  });

  it('manual path with no provider email throws ReminderEmailNeeded (the control shows a typed field, never enrols silently)', async () => {
    githubAccountEmail.mockResolvedValue(null);
    const f = mockFetchOk();
    const { optInToReminders, ReminderEmailNeeded } = await loadReminders();

    await expect(optInToReminders('github')).rejects.toBeInstanceOf(ReminderEmailNeeded);
    expect(f).not.toHaveBeenCalled();
    // The real class (the control's pin test mocks ./reminders with its own copy): the ruled sentence, 2026-11-27.
    expect(new ReminderEmailNeeded().message).toBe('We could not read the email address on your cloud storage account. Type the address reminders should go to.');
  });

  it('manual path with a typed address posts that address', async () => {
    githubAccountEmail.mockResolvedValue(null);
    const f = mockFetchOk({ token: 'new-cap-token', email: 'typed@example.com' });
    const { optInToReminders } = await loadReminders();

    await optInToReminders('github', { email: 'typed@example.com' });

    // A typed address is never dressed up as the cloud lane it was typed on.
    expect(postedBody(f)).toMatchObject({ provider: 'typed', email: 'typed@example.com' });
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', email: 'typed@example.com', provider: 'github' }), '[0,null]');
  });

  it('swallows a failing server — an enrolment nobody asked for cannot raise an error', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { autoEnrolReminders } = await loadReminders();

    await expect(autoEnrolReminders('google-drive')).resolves.toBeUndefined();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('retries a TRANSIENT failure on the next visit (500 must not be permanent)', async () => {
    const f = vi.fn(async () => new Response('nope', { status: 500 }));
    vi.stubGlobal('fetch', f);
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('github');
    await autoEnrolReminders('github');

    expect(f).toHaveBeenCalledTimes(2);
  });
});

describe('US-17 AC4/AC6 — enrolment never overrides a decision, and never happens without a cloud', () => {
  it('AC4: a cancelled opt-in in the file is NEVER re-enrolled (the off switch has to stick)', async () => {
    getReminderOptIn.mockReturnValue({ ...ACTIVE, status: 'cancelled' });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('google-drive');

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('does not re-enrol (or re-mint a token) when already active on this provider', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('google-drive');

    expect(f).not.toHaveBeenCalled();
  });

  it('AC6: a device-only or WebDAV user is never enrolled (no account email exists)', async () => {
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('local');
    await autoEnrolReminders('self-host');

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('the Pages / self-host build never auto-enrols — that surface has no Brad server', async () => {
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders(false);

    await autoEnrolReminders('google-drive');

    expect(f).not.toHaveBeenCalled();
  });
});

describe('US-17 — switching clouds moves the reminders, it does not duplicate them', () => {
  it('drops the row at the abandoned account before enrolling the new one', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');

    // Rows are keyed by EMAIL server-side, so the new opt-in cannot replace the
    // old one — without this cancel the user gets reminders at both addresses.
    expect(postedBody(f, 0)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
    expect(postedBody(f, 1).op).toBe('optin');
    expect(postedBody(f, 1).provider).toBe('dropbox');
  });

  // US-17 AC19 (review R4): a stored row with no address is never the same inbox; the switch goes ahead.
  it.each([['absent', undefined], ['null', null], ['empty', '']] as const)('an addressless stored row (%s) switches to a cloud with a known address', async (_case, email) => {
    getReminderOptIn.mockReturnValue({ ...ACTIVE, email: email as unknown as string });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('dropbox');
    expect(postedBody(f, 0)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
    expect(postedBody(f, 1)).toMatchObject({ op: 'optin', provider: 'dropbox', email: 'dbx@example.com' });
  });

  // I3: the switch decides its cancel after the proof, from the opt-in standing then.
  it('a Turn off taken in while the switch fetches its proof stands: no cancel, no enrolment', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    getReminderIdToken.mockImplementationOnce(async () => {
      getReminderOptIn.mockReturnValue({ ...ACTIVE, status: 'cancelled', lamport: 4 });
      return 'signed-id-token';
    });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('dropbox');
    expect(f).not.toHaveBeenCalled();
  });

  // I3 (review R1): the full row, stamp included: a same-token re-enrolment with a newer stamp is spared.
  it('a same-token Drive re-enrolment taken in while the switch fetches its proof: no cancel, no enrolment', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    getReminderIdToken.mockImplementationOnce(async () => {
      getReminderOptIn.mockReturnValue({ ...ACTIVE, updatedAt: '2026-08-02T00:00:00.000Z', lamport: 4 });
      return 'signed-id-token';
    });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('dropbox');
    expect(f).not.toHaveBeenCalled();
  });

  it('does not count the switch as an opt-out (it would poison the kill criterion)', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');

    expect(trackProductEvent).not.toHaveBeenCalledWith('reminder_optout');
  });

  // Adversary R3 (2026-10-14): a refused cancel used to fall through to the
  // enrolment, which wrote the new token over the old one. The old row then
  // had no token anywhere and kept emailing the abandoned inbox for good.
  it.each([400, 429, 500, 503])('a cancel answered %i stops the switch: no enrolment, the old token kept, retried next visit', async (status) => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive
    const f = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('{}', { status }));
    vi.stubGlobal('fetch', f);
    const { autoEnrolReminders } = await loadReminders();

    await expect(autoEnrolReminders('dropbox')).resolves.toBeUndefined();

    expect(f).toHaveBeenCalledTimes(1);
    expect(postedBody(f, 0).op).toBe('cancel');
    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(window.dispatchEvent).not.toHaveBeenCalled();

    // Next visit, the server answers: the old row goes, then the new cloud enrols.
    const next = mockFetchOk();
    await autoEnrolReminders('dropbox');
    expect(postedBody(next, 0)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
    expect(postedBody(next, 1)).toMatchObject({ op: 'optin', provider: 'dropbox' });
    expect(setReminderOptIn).toHaveBeenCalledWith({ status: 'active', token: 'new-cap-token', email: 'user@example.com', provider: 'dropbox' }, '[0,null]');
  });

  it('a cancel that never reaches the server stops the switch too', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('fetch', f);
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');

    expect(f).toHaveBeenCalledTimes(1);
    expect(setReminderOptIn).not.toHaveBeenCalled();
    // The user's own network, not a refusal: nothing for Sentry.
    expect(captureException).not.toHaveBeenCalled();
  });

  // Adversary R2 (2026-10-14): a refused switch cancel is retried on every
  // visit, and console.warn was the only trace. The error names the status
  // code and nothing else: no address, no schedule, no age.
  it('a refused switch cancel goes to Sentry with the status code only', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"Too many requests"}', { status: 429 })));
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('dropbox');

    expect(captureException).toHaveBeenCalledTimes(1);
    const [err, context] = captureException.mock.calls[0];
    expect((err as Error).message).toBe('Old reminder row cancel failed (429).');
    expect(context).toEqual({ tags: { area: 'reminders', op: 'switch-cancel' } });
    expect(JSON.stringify([(err as Error).message, context])).not.toMatch(/@|example|lipid|blood/i);
  });

  // Adversary R1 (2026-10-14): the new address may already hold a row (a typed
  // capture, another device). The server refreshes it and returns no token, so
  // there is nothing to write. The file keeps the old opt-in and the next visit
  // tries again; no push may 404 the old token into a "cancelled" they never chose.
  it('a different-email switch answered "refreshed": no file write, no notice, and no push in the meantime', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive, user@example.com
    const f = mockFetchOk({ refreshed: true, email: 'dbx@example.com' });
    const { autoEnrolReminders, pushReminderSchedule } = await loadReminders();

    await autoEnrolReminders('dropbox');
    expect(postedBody(f, 0).op).toBe('cancel');
    expect(postedBody(f, 1)).toMatchObject({ op: 'optin', provider: 'dropbox', email: 'dbx@example.com' });
    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('hr_reminders_notice')).toBeNull();

    await pushReminderSchedule('dropbox');
    await pushReminderSchedule('dropbox', true);
    expect(f).toHaveBeenCalledTimes(2);
  });
});

// US-17 AC12 (adversary R1, 2026-10-14): rows are keyed by email, so a switch
// to a cloud with the SAME address has nothing to move. The old token still
// owns that row. Cancelling it and opting the address in again got a
// `refreshed` reply with no token, so the file kept the old provider and every
// load cancelled and refreshed again, until the limiter's 429 left the row
// tombstoned and the next push's 404 wrote a "cancelled" nobody chose.
describe('US-17 AC12 — a switch to a cloud with the same email keeps the row', () => {
  it.each([
    ['dropbox', 'github', ' GH@Example.com'],
    ['google-drive', 'dropbox', 'dbx@example.com'],
  ] as const)('%s to %s: no cancel, no opt-in; the file takes the new provider and the next load does nothing', async (from, to, email) => {
    let file: FileReminderOptIn | undefined = { ...ACTIVE, provider: from, email };
    getReminderOptIn.mockImplementation(() => file);
    setReminderOptIn.mockImplementationOnce((fields: Omit<FileReminderOptIn, 'updatedAt' | 'lamport'>) => {
      file = { ...fields, updatedAt: '2026-10-14T00:00:00.000Z', lamport: 4 };
      return true;
    });
    const f = mockFetchOk();
    const { autoEnrolReminders, pushReminderSchedule } = await loadReminders();

    await autoEnrolReminders(to);

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).toHaveBeenCalledTimes(1);
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ status: 'active', token: 'cap-token', email, provider: to }), '[0,null]');
    expect(flushRoadmapStore).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).not.toHaveBeenCalled();

    await autoEnrolReminders(to);
    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).toHaveBeenCalledTimes(1);

    // The old token keeps the row's schedule current from the new cloud.
    await pushReminderSchedule(to);
    expect(f).toHaveBeenCalledTimes(1);
    expect(postedBody(f)).toMatchObject({ op: 'update', token: 'cap-token' });
  });
});

// Codex R1/R2 on a9966d80 (2026-10-14). R2: Drive's identity carries an ID
// token, not an email, so a same-address switch TO Drive must compare against
// the account email the browser holds. R1: an erase (or any change) that lands
// while the identity lookup is pending must never be overwritten by the opt-in
// captured before it.
describe('US-17 AC12 — the same-address shortcut, to Drive and across an erase', () => {
  it('dropbox to google-drive with a fresh ID token and the same account email: no POST, the token is kept', async () => {
    getReminderIdToken.mockResolvedValue('signed-id-token');
    driveAccountEmail.mockReturnValue('DBX@example.com ');
    getReminderOptIn.mockReturnValue({ ...ACTIVE, provider: 'dropbox', email: 'dbx@example.com' });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('google-drive');

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ token: 'cap-token', provider: 'google-drive' }), '[0,null]');
  });

  it('an erase that lands while the identity lookup is pending is not overwritten', async () => {
    let file: FileReminderOptIn | undefined = { ...ACTIVE, provider: 'dropbox', email: 'gh@example.com' };
    getReminderOptIn.mockImplementation(() => file);
    let release!: (v: string | null) => void;
    githubAccountEmail.mockImplementation(() => new Promise((r) => { release = r; }));
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    const run = autoEnrolReminders('github');
    await Promise.resolve();
    // Delete all my data: the file's opt-in is now cancelled and blank.
    file = { status: 'cancelled', token: '', email: '', provider: 'dropbox', updatedAt: '2026-10-14T00:00:00.000Z', lamport: 9 };
    release('gh@example.com');
    await run;

    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(flushRoadmapStore).not.toHaveBeenCalled();
    expect(f).not.toHaveBeenCalled();
  });
});

// Orchestrator decision (2026-10-14): a switch to a cloud that gives no address
// yet keeps the old row. Cancelling it first left a tombstoned row while the
// control still read "on".
describe('US-17 AC12 — a switch to a cloud with no address keeps the old row', () => {
  it('dropbox to github with no GitHub email: no cancel, no opt-in, the file is untouched', async () => {
    githubAccountEmail.mockResolvedValue(null);
    getReminderOptIn.mockReturnValue({ ...ACTIVE, provider: 'dropbox', email: 'dbx@example.com' });
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('github');

    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });
});

// Adversary R4 (2026-10-14): app load fired the push and the auto-enrolment
// together. A push carrying the old token could land after the switch's cancel
// had tombstoned the row and fill it again, or 404 into a "cancelled" the user
// never chose. The load push now runs after the enrolment, and it is held only
// from the switch's cancel until the new token lands (across visits too: "a
// switch's cancel is remembered across visits"). Any other push goes ahead.
describe('US-17 AC12 — no schedule push while a cloud switch is pending', () => {
  it('after this page\'s switch cancelled the old row and its enrolment did not land, the push is held, on load or on tab hide', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive, user@
    githubAccountEmail.mockResolvedValue('other@example.com');
    const f = mockFetchOk({ email: 'other@example.com' }); // the opt-in answers refreshed: no token
    const { autoEnrolReminders, pushReminderSchedule } = await loadReminders();

    await autoEnrolReminders('github');
    expect(postedBody(f, 0)).toMatchObject({ op: 'cancel', token: 'cap-token' });
    const sent = f.mock.calls.length;

    await pushReminderSchedule('github');
    await pushReminderSchedule('github', true);

    expect(f).toHaveBeenCalledTimes(sent);
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('an opt-in from another cloud with no switch run on this page keeps its schedule current (adversary R2)', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive
    const f = mockFetchOk({ ok: true });
    const { pushReminderSchedule } = await loadReminders();

    await pushReminderSchedule('github');

    expect(postedBody(f)).toMatchObject({ op: 'update', token: 'cap-token' });
  });

  it.each(['local', 'self-host'] as const)('no switch can run on %s, so the push goes ahead as before', async (backend) => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ ok: true });
    const { pushReminderSchedule } = await loadReminders();

    await pushReminderSchedule(backend);

    expect(postedBody(f)).toMatchObject({ op: 'update', token: 'cap-token' });
  });

  it('the Pages build never switches, so the push goes ahead as before', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ ok: true });
    const { pushReminderSchedule } = await loadReminders(false);

    await pushReminderSchedule('dropbox');

    expect(postedBody(f)).toMatchObject({ op: 'update', token: 'cap-token' });
  });

  it('a known minor mid-switch is still turned off (auto-enrolment never runs for them)', async () => {
    isKnownMinorNow.mockReturnValue(true);
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ ok: true });
    const { pushReminderSchedule } = await loadReminders();

    await pushReminderSchedule('dropbox');

    expect(postedBody(f)).toMatchObject({ op: 'cancel', token: 'cap-token' });
  });
});

/** A fetch that answers each op its own way; a throw is a network failure. */
function fetchByOp(answer: (op: string) => Response): FetchMock {
  const f = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(
    async (_input, init) => answer(JSON.parse(init!.body as string).op as string),
  );
  vi.stubGlobal('fetch', f);
  return f;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const SWITCH_MARKER = 'hr_reminders_switch_cancelled';

// Deploy-gate adversary R1 on 028a627a (2026-10-14): the push hold lived for
// one page, but the tombstone it protects lives on the server. A switch that
// cancelled the old row and then failed to enrol left the old opt-in in the
// file. On the next visit nothing held the push, and its 404 wrote a
// "cancelled" the user never chose.
describe('US-17 AC12 — a switch\'s cancel is remembered across visits', () => {
  it.each([
    ['a 500', () => json({}, 500)],
    ['a 429', () => json({ error: 'Too many requests' }, 429)],
    ['a network failure', (): Response => { throw new TypeError('Failed to fetch'); }],
  ])('visit 1 cancels and the enrolment fails (%s); visit 2 sends no push and writes no "cancelled"', async (_label, optinAnswer) => {
    getReminderOptIn.mockReturnValue(ACTIVE); // active on google-drive
    githubAccountEmail.mockResolvedValue('other@example.com');
    const visit1 = fetchByOp((op) => (op === 'cancel' ? json({ ok: true }) : optinAnswer()));
    await (await loadReminders()).autoEnrolReminders('github');
    expect(postedBody(visit1, 0)).toMatchObject({ op: 'cancel', token: 'cap-token' });
    expect(postedBody(visit1, 1).op).toBe('optin');

    // Visit 2: the lookup fails before the switch can retry; the old row is a tombstone.
    githubAccountEmail.mockRejectedValue(new Error('network'));
    const visit2 = fetchByOp(() => json({ error: 'Unknown token' }, 404));
    const second = await loadReminders();
    await second.autoEnrolReminders('github');
    await second.pushReminderSchedule('github');
    await second.pushReminderSchedule('github', true);

    expect(visit2).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('visit 1 cancels and the new cloud then gives no address (the block key); visit 2 sends no push', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    githubAccountEmail.mockResolvedValueOnce('other@example.com').mockResolvedValueOnce(null);
    fetchByOp(() => json({ ok: true }));
    await (await loadReminders()).autoEnrolReminders('github');
    expect(localStorage.getItem('hr_reminders_autoenrol_blocked')).toBe('1');

    const visit2 = fetchByOp(() => json({ error: 'Unknown token' }, 404));
    const second = await loadReminders();
    await second.autoEnrolReminders('github');
    await second.pushReminderSchedule('github');

    expect(visit2).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('a 404 on the token this browser\'s switch cancelled is not an unsubscribe (back on the old cloud)', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    githubAccountEmail.mockResolvedValue('other@example.com');
    fetchByOp((op) => (op === 'cancel' ? json({ ok: true }) : json({}, 500)));
    await (await loadReminders()).autoEnrolReminders('github');

    const visit2 = fetchByOp(() => json({ error: 'Unknown token' }, 404));
    await (await loadReminders()).pushReminderSchedule('google-drive');

    expect(postedBody(visit2)).toMatchObject({ op: 'update', token: 'cap-token' });
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('the marker is written before the cancel and cleared when the enrolment lands', async () => {
    let file: FileReminderOptIn | undefined = ACTIVE;
    getReminderOptIn.mockImplementation(() => file);
    // Each row of the edit lands in turn; the last is the stored object.
    setReminderOptIn.mockImplementation((fields: Omit<FileReminderOptIn, 'updatedAt' | 'lamport'>) => {
      file = { ...fields, updatedAt: '2026-10-14T00:00:00.000Z', lamport: 4 };
      return true;
    });
    githubAccountEmail.mockResolvedValue('other@example.com');
    const seen: Array<string | null> = [];
    fetchByOp((op) => {
      seen.push(localStorage.getItem(SWITCH_MARKER));
      return op === 'cancel' ? json({ ok: true }) : json({ token: 'new-cap-token', email: 'other@example.com' });
    });

    await (await loadReminders()).autoEnrolReminders('github');

    expect(seen).toEqual(['cap-token', 'cap-token']);
    expect(file).toMatchObject({ status: 'active', token: 'new-cap-token', provider: 'github' });
    expect(localStorage.getItem(SWITCH_MARKER)).toBeNull();
  });

  it('a refused cancel leaves no marker: the old row is live, so pushes carry on', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    githubAccountEmail.mockResolvedValue('other@example.com');
    const seen: Array<string | null> = [];
    fetchByOp(() => { seen.push(localStorage.getItem(SWITCH_MARKER)); return json({}, 503); });

    await (await loadReminders()).autoEnrolReminders('github');

    expect(seen).toEqual(['cap-token']);
    expect(localStorage.getItem(SWITCH_MARKER)).toBeNull();
  });
});

// Deploy-gate adversary R2 on 028a627a (2026-10-14): after the switch's
// identity recheck the enrolment still awaits the cancel, a second lookup and
// the optin POST. An erase or a Turn off in that window was overwritten by
// the new token (US-11 AC4, US-17 AC4).
describe('US-17 AC4 / US-11 AC4 — a decision made during a silent enrolment stands', () => {
  const ERASED: FileReminderOptIn = { status: 'cancelled', token: '', email: '', provider: 'google-drive', updatedAt: '2026-10-14T00:00:00.000Z', lamport: 9 };

  it.each(['cancel', 'optin'])('an erase during the switch\'s %s fetch: no active opt-in written, the new token\'s row cancelled', async (during) => {
    let file: FileReminderOptIn | undefined = ACTIVE; // active on google-drive
    getReminderOptIn.mockImplementation(() => file);
    githubAccountEmail.mockResolvedValue('other@example.com');
    const f = fetchByOp((op) => {
      if (op === during) file = ERASED;
      return op === 'optin' ? json({ token: 'new-cap-token', email: 'other@example.com' }) : json({ ok: true });
    });

    await (await loadReminders()).autoEnrolReminders('github');

    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(f.mock.calls.map((_c, i) => postedBody(f, i).op)).toEqual(['cancel', 'optin', 'cancel']);
    expect(postedBody(f, 2)).toEqual({ op: 'cancel', token: 'new-cap-token' });
    expect(trackProductEvent).not.toHaveBeenCalled(); // not the user's opt-out
    expect(window.dispatchEvent).not.toHaveBeenCalled(); // no enrolment notice
  });

  it('a first enrolment whose file records a decision by the time the optin answers: nothing written, the row cancelled', async () => {
    let file: FileReminderOptIn | undefined;
    getReminderOptIn.mockImplementation(() => file);
    const f = fetchByOp((op) => {
      if (op === 'optin') file = { ...ACTIVE, status: 'cancelled', provider: 'dropbox' }; // another device turned it off
      return op === 'optin' ? json({ token: 'new-cap-token', email: 'dbx@example.com' }) : json({ ok: true });
    });

    await (await loadReminders()).autoEnrolReminders('dropbox');

    expect(setReminderOptIn).not.toHaveBeenCalled();
    expect(postedBody(f, 1)).toEqual({ op: 'cancel', token: 'new-cap-token' });
  });

  it('a refused cancel of the superseded row goes to Sentry with the status code only', async () => {
    let file: FileReminderOptIn | undefined;
    getReminderOptIn.mockImplementation(() => file);
    fetchByOp((op) => {
      if (op === 'optin') { file = ERASED; return json({ token: 'new-cap-token', email: 'dbx@example.com' }); }
      return json({}, 500);
    });

    await (await loadReminders()).autoEnrolReminders('dropbox');

    expect(captureException).toHaveBeenCalledTimes(1);
    const [err, context] = captureException.mock.calls[0];
    expect((err as Error).message).toBe('Superseded reminder row cancel failed (500).');
    expect(context).toEqual({ tags: { area: 'reminders', op: 'superseded-cancel' } });
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('the file meanwhile holds the SAME token active (the verified lane keeps its token): left alone, never cancelled', async () => {
    let file: FileReminderOptIn | undefined;
    getReminderOptIn.mockImplementation(() => file);
    const f = fetchByOp(() => {
      file = { ...ACTIVE, token: 'new-cap-token' }; // the manual toggle landed first
      return json({ token: 'new-cap-token', email: 'user@example.com' });
    });

    await (await loadReminders()).autoEnrolReminders('google-drive');

    expect(f).toHaveBeenCalledTimes(1);
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });
});

describe('US-17 AC12 — a late 404 never overwrites a newer opt-in (Codex R1)', () => {
  it('a push whose 404 lands after the file moved to a new token writes nothing', async () => {
    let file: FileReminderOptIn | undefined = { ...ACTIVE };
    getReminderOptIn.mockImplementation(() => file);
    let respond!: (r: Response) => void;
    const f = vi.fn(() => new Promise<Response>((r) => { respond = r; }));
    vi.stubGlobal('fetch', f);
    const { pushReminderSchedule } = await loadReminders();

    const push = pushReminderSchedule('google-drive', true);
    await Promise.resolve();
    // Meanwhile a switch saved a new opt-in.
    file = { ...ACTIVE, token: 'new-cap-token', provider: 'dropbox', lamport: 7 };
    respond(new Response('{}', { status: 404 }));
    await push;

    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('a 404 on a token a switch cancelled while the push was in flight writes nothing', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    let respond!: (r: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => { respond = r; })));
    const { pushReminderSchedule } = await loadReminders();

    const push = pushReminderSchedule('google-drive', true);
    await Promise.resolve();
    localStorage.setItem('hr_reminders_switch_cancelled', ACTIVE.token);
    respond(new Response('{}', { status: 404 }));
    await push;

    expect(setReminderOptIn).not.toHaveBeenCalled();
  });
});

describe('US-17 AC12 — the switch marker survives a refused retry and an erase race (Codex, 2026-10-14)', () => {
  it('a refused cancel RETRY keeps an earlier visit\'s marker, so the push stays held', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE); // drive, user@
    githubAccountEmail.mockResolvedValue('other@example.com');
    const { autoEnrolReminders, pushReminderSchedule } = await loadReminders();
    localStorage.setItem(SWITCH_MARKER, ACTIVE.token); // visit 1 cancelled, its enrolment failed
    const f = fetchByOp((op) => (op === 'cancel' ? json({}, 503) : json({}, 404)));

    await autoEnrolReminders('github'); // the retry is refused
    expect(localStorage.getItem(SWITCH_MARKER)).toBe(ACTIVE.token);
    const sent = f.mock.calls.length;

    await pushReminderSchedule('github');
    expect(f).toHaveBeenCalledTimes(sent);
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('an enrolment superseded by an erase leaves no marker behind', async () => {
    let file: FileReminderOptIn | undefined = { ...ACTIVE };
    getReminderOptIn.mockImplementation(() => file);
    githubAccountEmail.mockResolvedValue('other@example.com');
    fetchByOp((op) => {
      if (op === 'optin') file = { status: 'cancelled', token: '', email: '', provider: 'google-drive', updatedAt: '2026-10-14T00:00:00.000Z', lamport: 9 };
      return op === 'optin' ? json({ token: 'new-cap-token', email: 'other@example.com' }) : json({ ok: true });
    });
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('github');

    expect(localStorage.getItem(SWITCH_MARKER)).toBeNull();
  });
});

describe('US-11 AC4 — an erase during a switch leaves no marker, whatever the enrolment answers (Codex, 2026-10-14)', () => {
  it.each([
    ['a refused optin (503)', () => json({}, 503)],
    ['a tokenless refreshed optin', () => json({ email: 'other@example.com' })],
  ] as const)('%s', async (_label, optinAnswer) => {
    let file: FileReminderOptIn | undefined = { ...ACTIVE };
    getReminderOptIn.mockImplementation(() => file);
    githubAccountEmail.mockResolvedValue('other@example.com');
    fetchByOp((op) => {
      if (op === 'optin') {
        file = { status: 'cancelled', token: '', email: '', provider: 'google-drive', updatedAt: '2026-10-14T00:00:00.000Z', lamport: 9 };
        return optinAnswer();
      }
      return json({ ok: true });
    });
    const { autoEnrolReminders } = await loadReminders();

    await autoEnrolReminders('github');

    expect(localStorage.getItem(SWITCH_MARKER)).toBeNull();
  });
});

describe('US-11 AC4 — an erase clears the switch marker', () => {
  it('the commit removes hr_reminders_switch_cancelled, even with no active opt-in; the prepare leaves it', async () => {
    getReminderOptIn.mockReturnValue(undefined);
    mockFetchOk({ ok: true });
    const { cancelRemindersForErase } = await loadReminders();
    localStorage.setItem('hr_reminders_switch_cancelled', 'old-cap-token');

    const commit = await cancelRemindersForErase();
    expect(localStorage.getItem('hr_reminders_switch_cancelled')).toBe('old-cap-token');
    await commit();

    expect(localStorage.getItem('hr_reminders_switch_cancelled')).toBeNull();
  });
});

describe('US-17 AC1b, US-11 AC4c — erasing your data reaches the server row too, once the erase stands', () => {
  it('the prepare sends nothing; its commit cancels with the token read before the erase and the Drive proof, keepalive', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ ok: true });
    const { cancelRemindersForErase } = await loadReminders();

    const commit = await cancelRemindersForErase();
    expect(f).not.toHaveBeenCalled();
    getReminderOptIn.mockReturnValue(undefined); // the erased file holds no token
    await commit({ observed: ACTIVE, landed: undefined });

    expect(postedBody(f)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
    expect((f.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });

  it('US-11 AC15: a Drive row whose status cannot be read is cancelled with the Drive proof too', async () => {
    const unclear = { ...ACTIVE, status: 'paused' as 'active' };
    getReminderOptIn.mockReturnValue(unclear);
    const f = mockFetchOk({ ok: true });
    const { cancelRemindersForErase } = await loadReminders();

    const commit = await cancelRemindersForErase();
    getReminderOptIn.mockReturnValue(undefined);
    await commit({ observed: unclear, landed: undefined });

    expect(postedBody(f)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
  });

  it('is not counted as an opt-out — they erased everything, they did not judge reminders', async () => {
    getReminderOptIn.mockReturnValueOnce(ACTIVE).mockReturnValue(undefined); // the erased record holds no token
    const f = mockFetchOk({ ok: true });
    const { cancelRemindersForErase } = await loadReminders();

    await (await cancelRemindersForErase())({ observed: ACTIVE, landed: undefined });

    expect(f).toHaveBeenCalledTimes(1);
    expect(trackProductEvent).not.toHaveBeenCalled();
  });

  it('reports a refused delete by its status alone, rather than swallowing it (an orphaned row still emails)', async () => {
    getReminderOptIn.mockReturnValueOnce(ACTIVE).mockReturnValue(undefined); // the erased record holds no token
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { cancelRemindersForErase } = await loadReminders();

    await (await cancelRemindersForErase())({ observed: ACTIVE, landed: undefined });

    expect(captureException).toHaveBeenCalledTimes(1);
    const [err] = captureException.mock.calls[0];
    expect((err as Error).message).toBe('Reminder row delete failed (500).');
  });

  it('no-ops when there is nothing enrolled', async () => {
    getReminderOptIn.mockReturnValue(undefined);
    const f = mockFetchOk();
    const { cancelRemindersForErase } = await loadReminders();

    await (await cancelRemindersForErase())();

    expect(f).not.toHaveBeenCalled();
  });
});

// US-11 AC4c, AC15: the erase's reminders teardown is one state, changed only by
// this pure transition; what the erase saw is the session's observed set (I1).
describe('US-11 AC4c, AC15 — the EraseCancel transition and what the commit sends', () => {
  type State = import('./reminders-erase-cancel').EraseCancel;
  type Event = import('./reminders-erase-cancel').EraseCancelEvent;
  const ready = (proof: string | null = null): State => ({ kind: 'ready', proof });
  const rows: [string, State, Event, State][] = [
    ['prepared from done: ready, no proof yet', { kind: 'done' }, { type: 'prepared' }, ready()],
    ['prepared again starts afresh', ready('test-proof'), { type: 'prepared' }, ready()],
    ['prepared after a failed prepare: ready', { kind: 'unprepared' }, { type: 'prepared' }, ready()],
    ['proved keeps the proof', ready(), { type: 'proved', proof: 'test-proof' }, ready('test-proof')],
    ['proved outside ready changes nothing', { kind: 'done' }, { type: 'proved', proof: 'test-proof' }, { kind: 'done' }],
    ['the prepare failed: unprepared, nothing kept', ready('test-proof'), { type: 'failed' }, { kind: 'unprepared' }],
    ['failed outside ready changes nothing', { kind: 'done' }, { type: 'failed' }, { kind: 'done' }],
    ['committed from ready: done', ready('test-proof'), { type: 'committed' }, { kind: 'done' }],
    ['committed from unprepared: done', { kind: 'unprepared' }, { type: 'committed' }, { kind: 'done' }],
  ];
  it.each(rows)('%s', async (_name, state, event, next) => {
    await loadReminders();
    const { eraseCancelTransition } = await import('./reminders-erase-cancel');
    expect(eraseCancelTransition(state, event)).toEqual(next);
  });

  // What the commit cancels: every active row observed, never a token still active where the erase stands.
  const on = (token: string, status: 'active' | 'cancelled' = 'active'): FileReminderOptIn => ({ ...ACTIVE, token, status });
  const set = (...optIns: FileReminderOptIn[]): FileReminderOptIn => ({ ...optIns[0], tokens: optIns.slice(1) });
  const sends: [string, FileReminderOptIn | undefined, (FileReminderOptIn | undefined)[], string[]][] = [
    ['every active row observed, the record erased', set(on('test-token-a'), on('test-token-b')), [undefined], ['test-token-a', 'test-token-b']],
    ['a cancelled row observed is not cancelled again', set(on('test-token-a'), on('test-token-c', 'cancelled')), [undefined], ['test-token-a']],
    ['not a token the standing record holds active', set(on('test-token-a'), on('test-token-b')), [on('test-token-b')], ['test-token-a']],
    ['not a token active only in a nested standing row', set(on('test-token-a'), on('test-token-b')), [{ ...on('', 'cancelled'), tokens: [on('test-token-b')] }], ['test-token-a']],
    ['a token a standing row holds cancelled is still cancelled', set(on('test-token-a'), on('test-token-b')), [on('test-token-b', 'cancelled')], ['test-token-a', 'test-token-b']],
    ['not a token active in the copy that took the write', set(on('test-token-a'), on('test-token-b')), [on('test-token-a'), undefined], ['test-token-b']],
    ['a standing token never observed changes nothing', on('test-token-a'), [on('test-token-c')], ['test-token-a']],
    ['nothing observed, nothing sent', undefined, [undefined], []],
    ['a row whose status cannot be read is cancelled', set(on('test-token-a', 'paused' as 'active'), { ...on('test-token-b'), status: undefined } as unknown as FileReminderOptIn), [undefined], ['test-token-a', 'test-token-b']],
    ['a standing row whose status cannot be read is no consent', on('test-token-a'), [on('test-token-a', 'paused' as 'active')], ['test-token-a']],
  ];
  it.each(sends)('toCancel: %s', async (_name, observed, standing, out) => {
    await loadReminders();
    const { toCancel } = await import('@roadmap/health-core/reminder-rows');
    expect(toCancel(observed, standing).map((r) => r.token)).toEqual(out);
  });
});

describe('US-17 — turning reminders off is counted', () => {
  // US-17 AC1b (2026-10-14): `idToken: null` was a 400 at the route's zod
  // `.optional()`, so this cancel never reached the row. The key is left out.
  it('a Dropbox cancel carries no proof (no idToken key → the server tombstones)', async () => {
    getReminderOptIn.mockReturnValue({ ...ACTIVE, provider: 'dropbox' });
    const f = mockFetchOk({ ok: true });
    const { cancelReminders } = await loadReminders();

    await cancelReminders();

    expect(postedBody(f)).toEqual({ op: 'cancel', token: 'cap-token' });
  });

  it('fires reminder_optout after the server row is cancelled and the file flipped', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ ok: true });
    const { cancelReminders } = await loadReminders();

    await cancelReminders();

    expect(postedBody(f)).toEqual({ op: 'cancel', token: 'cap-token', idToken: 'signed-id-token' });
    expect(setReminderOptIn).toHaveBeenCalledWith({ ...ACTIVE, status: 'cancelled' }, '[0,null]');
    // Tagged with the lane (US-23: typed and cloud ratios are judged apart).
    expect(trackProductEvent).toHaveBeenCalledWith('reminder_optout', { provider: 'google-drive' });
  });

  it('does NOT count an opt-out the server refused — the ratio must stay honest', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { cancelReminders } = await loadReminders();

    await expect(cancelReminders()).rejects.toThrow();
    expect(trackProductEvent).not.toHaveBeenCalled();
  });
});

// US-17 AC17 (H18e/f/g): a Turn off acts only on the opt-in it read. `asked`
// is the opt-in read when Turn off is asked; `now` is the record when the
// cancel answers. Rows 4 and 6 are US-11 AC4b's erase cases. Rows 6 and 6b
// are refused only after the POST went out; 6c and 6d are refused before it,
// so they post nothing (lead S59b, F1): `unshown` is stillShown false then.
describe('US-17 AC17 — a Turn off acts only on the opt-in it read', () => {
  const T1: FileReminderOptIn = { ...ACTIVE, provider: 'dropbox' };
  const ERASED: FileReminderOptIn = { ...T1, status: 'cancelled', token: '', email: '', lamport: 9 };
  type Row = {
    asked: FileReminderOptIn | undefined; now?: FileReminderOptIn | undefined; status?: number; refused?: boolean; erasedTo?: string;
    unshown?: boolean; posts: boolean; writes: boolean; counts: boolean; throws?: string;
  };
  const rows: [string, Row][] = [
    ['1 the same opt-in: post, write cancelled, count', { asked: T1, now: T1, posts: true, writes: true, counts: true }],
    ['2 another device turned on (T2) meanwhile: no write, no count [H18e]', { asked: T1, now: { ...T1, token: 'test-token-new', lamport: 5 }, posts: true, writes: false, counts: false }],
    ['3 another device turned it off meanwhile: no write, no second count', { asked: T1, now: { ...T1, status: 'cancelled', lamport: 5 }, posts: true, writes: false, counts: false }],
    ['4 an erase landed meanwhile (cancelled, no token): no write', { asked: T1, now: ERASED, posts: true, writes: false, counts: false }],
    ['5 the opt-in is gone meanwhile: no write', { asked: T1, now: undefined, posts: true, writes: false, counts: false }],
    ['6 the write is refused (an erase runs): ERASE_IN_PROGRESS, no count [H18f]', { asked: T1, now: T1, refused: true, posts: true, writes: true, counts: false, throws: 'Your data is being deleted. Try again in a moment.' }],
    ['6b the write is refused at another erase, none running: RECORD_CHANGED_SINCE_ASKED, no count', { asked: T1, now: T1, refused: true, erasedTo: '[1,"2026-11-14T00:00:00.000Z"]', posts: true, writes: true, counts: false, throws: 'Not saved: your record changed since you asked.' }],
    ['6c the record is at another erase when the POST would go, none running: RECORD_CHANGED_SINCE_ASKED, no post [S59b F1]', { asked: T1, now: T1, unshown: true, erasedTo: '[1,"2026-11-14T00:00:00.000Z"]', posts: false, writes: false, counts: false, throws: 'Not saved: your record changed since you asked.' }],
    ["6d this tab's erase runs when the POST would go: ERASE_IN_PROGRESS, no post [S59b F1]", { asked: T1, now: T1, unshown: true, posts: false, writes: false, counts: false, throws: 'Your data is being deleted. Try again in a moment.' }],
    ['7 already cancelled: no post, no write, no count [H18g]', { asked: { ...T1, status: 'cancelled' }, posts: false, writes: false, counts: false }],
    ['8 an erased file (cancelled, token \'\'): no post, so no 400 [H18g]', { asked: ERASED, posts: false, writes: false, counts: false }],
    ['9 nothing enrolled: no post', { asked: undefined, posts: false, writes: false, counts: false }],
    ['10 the server answers 500: throws, no write, no count', { asked: T1, now: T1, status: 500, posts: true, writes: false, counts: false, throws: 'Reminders may still be on. Please try again.' }],
  ];
  it.each(rows)('%s', async (_name, row) => {
    // Read at the Turn off and again just before its POST (US-17 AC19, review R1); `now` is the record once the cancel answers.
    getReminderOptIn.mockReturnValueOnce(row.asked).mockReturnValueOnce(row.asked).mockReturnValue('now' in row ? row.now : row.asked);
    if (row.refused) setReminderOptIn.mockReturnValueOnce(false);
    if (row.erasedTo) getEraseIdentity.mockReturnValue(row.erasedTo);
    if (row.unshown) stillShown.mockReturnValue(false);
    const f = vi.fn(async () => new Response('{}', { status: row.status ?? 200 }));
    vi.stubGlobal('fetch', f);
    const { cancelReminders } = await loadReminders();

    const done = cancelReminders();
    if (row.throws) await expect(done).rejects.toThrow(row.throws);
    else await done;

    expect(f).toHaveBeenCalledTimes(row.posts ? 1 : 0);
    if (row.writes) expect(setReminderOptIn).toHaveBeenCalledWith({ ...T1, status: 'cancelled' }, '[0,null]');
    else expect(setReminderOptIn).not.toHaveBeenCalled();
    if (row.counts) expect(trackProductEvent).toHaveBeenCalledWith('reminder_optout', { provider: 'dropbox' });
    else expect(trackProductEvent).not.toHaveBeenCalled();
  });
});

// US-07 AC6 (amended 2026-10-14): the plan is built for adults, and so are its
// reminders. The server holds no age, and it refills any pushed schedule with
// its annual check-in, so the browser is the only place a known minor can be
// kept out: no enrolment, no schedule push, and an existing row is turned off.
describe('US-07 AC6 — a known minor is never enrolled and their schedule is never pushed', () => {
  beforeEach(() => isKnownMinorNow.mockReturnValue(true));

  it('auto-enrolment does nothing at all for a known minor', async () => {
    const f = mockFetchOk();
    const { autoEnrolReminders } = await loadReminders();
    await autoEnrolReminders('google-drive');
    expect(f).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('the manual toggle refuses, in words, and posts nothing', async () => {
    const f = mockFetchOk();
    const { optInToReminders } = await loadReminders();
    await expect(optInToReminders('dropbox')).rejects.toThrow('Check-up reminders are for adults aged 18 and over.');
    expect(f).not.toHaveBeenCalled();
  });

  it('an enrolled minor: no schedule push; the row is turned off with the existing cancel', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ success: true });
    const { pushReminderSchedule } = await loadReminders();
    await pushReminderSchedule('google-drive');
    expect(f).toHaveBeenCalledTimes(1);
    expect(postedBody(f).op).toBe('cancel');
    expect(postedBody(f).token).toBe('cap-token');
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }), '[0,null]');
  });

  // Amended 2026-10-14: the cancel is the age gate's, not the user's opt-out,
  // so it never counts toward US-17's optout:optin kill criterion.
  it('the age gate\'s cancel is not counted as an opt-out', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    mockFetchOk({ success: true });
    const { pushReminderSchedule } = await loadReminders();
    await pushReminderSchedule('google-drive');
    expect(setReminderOptIn).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }), '[0,null]');
    expect(trackProductEvent).not.toHaveBeenCalled();
  });

  // Codex R2 (2026-10-14): on tab hide the cancel must leave with keepalive,
  // and before any wait on the Drive ID token, or the row can stay active.
  it('the hidden-tab push sends the cancel with keepalive, not waiting on the identity proof', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    getReminderIdToken.mockReturnValue(new Promise(() => {})); // a proof that never arrives
    const f = mockFetchOk({ success: true });
    const { pushReminderSchedule } = await loadReminders();
    void pushReminderSchedule('google-drive', true);
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect(postedBody(f).op).toBe('cancel');
    expect(postedBody(f).token).toBe('cap-token');
    expect((f.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
  });

  // Adversary R2 (2026-10-14): only a minor reaches this cancel, so a failure
  // reported to Sentry would put age data in telemetry. It retries next visit.
  it('a failed age-gate cancel sends nothing to Sentry, writes nothing, and does not throw', async () => {
    getReminderOptIn.mockReturnValue(ACTIVE);
    isKnownMinorNow.mockReturnValue(true);
    const f = mockFetchOk({ error: 'boom' });
    f.mockResolvedValue(new Response('{}', { status: 500 }));
    const { pushReminderSchedule } = await loadReminders();
    await expect(pushReminderSchedule('google-drive')).resolves.toBeUndefined();
    expect(f).toHaveBeenCalledTimes(1);
    expect(postedBody(f).op).toBe('cancel');
    expect(captureException).not.toHaveBeenCalled();
    expect(setReminderOptIn).not.toHaveBeenCalled();
  });

  it('an adult\'s failed push is still reported to Sentry', async () => {
    isKnownMinorNow.mockReturnValue(false);
    getReminderOptIn.mockReturnValue(ACTIVE);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const { pushReminderSchedule } = await loadReminders();
    await pushReminderSchedule('google-drive');
    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it('an adult is unchanged: the schedule is pushed', async () => {
    isKnownMinorNow.mockReturnValue(false);
    getReminderOptIn.mockReturnValue(ACTIVE);
    const f = mockFetchOk({ success: true });
    const { pushReminderSchedule } = await loadReminders();
    await pushReminderSchedule('google-drive');
    expect(f).toHaveBeenCalledTimes(1);
    expect(postedBody(f).op).toBe('update');
  });
});

it('US-17 only calls an unanswered enrolment uncertain', async () => {
  const { optInToReminders } = await loadReminders();
  const f = mockFetchOk();
  f.mockResolvedValueOnce(Response.json({ error: 'Denied' }, { status: 403 }));
  await expect(optInToReminders('github')).rejects.toThrow('Denied');
  f.mockRejectedValueOnce(new TypeError());
  await expect(optInToReminders('github')).rejects.toThrow('Reminders may already be on. Please try again.');
  flushRoadmapStore.mockRejectedValueOnce(Object.assign(new Error('sync'), { cause: 'unconfirmed-mirrored' }));
  await expect(optInToReminders('github')).rejects.toThrow('Not synced yet. Your changes are on this browser.');
});

describe('US-17 AC9 / US-23: reminder choices on this device', () => {
  beforeEach(async () => { await loadReminders(); });

  it.each([
    [null, 1], ['1', 0], ['', 0], ['{', 0], ['unknown', 0],
  ] as const)('reads %j before automatic enrolment', async (saved, posts) => {
    if (saved !== null) localStorage.setItem('hr_reminders_autoenrol_blocked', saved);
    const post = mockFetchOk({ email: '' });
    await reminders.autoEnrolReminders('google-drive');
    expect(post).toHaveBeenCalledTimes(posts);
  });

  it('keeps automatic enrolment off on a read error and accepts a manual choice', async () => {
    const read = localStorage.getItem;
    localStorage.getItem = key => {
      if (key === 'hr_reminders_autoenrol_blocked') throw new Error();
      return read(key);
    };
    const post = mockFetchOk({ email: '' });
    await reminders.autoEnrolReminders('google-drive');
    expect(post).toHaveBeenCalledTimes(0);
    await reminders.optInToReminders('google-drive');
    expect(post).toHaveBeenCalledTimes(1);
  });

  it.each(['unknown', 'cancelled', undefined])('keeps a saved row with status %s off', async status => {
    getReminderOptIn.mockReturnValue({ ...ACTIVE, status } as FileReminderOptIn);
    const post = mockFetchOk({ email: '' });
    await reminders.autoEnrolReminders('google-drive');
    expect(post).toHaveBeenCalledTimes(0);
  });
});
