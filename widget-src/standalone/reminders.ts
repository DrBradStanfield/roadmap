/**
 * Client half of the §10 email-reminders model.
 *
 * Opt-in:  compute the forward schedule from the user's file, read the
 *          account email from the connected cloud provider HERE (only Google
 *          sends a signed ID token instead — it grants nothing; US-17 AC7:
 *          no storage credential ever leaves the browser), POST both to
 *          Brad's server, and save the returned capability token in the
 *          user's OWN cloud file (it follows them across devices).
 *          Since US-17 this is DEFAULT-ON: autoEnrolReminders() runs the same
 *          path unprompted at app load (silent proof, no popup) for any
 *          connected cloud whose file records no decision yet. The old
 *          three-barrier opt-in produced ~1 enrolment in two months.
 * Re-push: on every app load (and tab-hide), recompute the schedule and
 *          push it — so the server's copy tracks the user's data without the
 *          server ever seeing that data. Deliberately UNCONDITIONAL (no
 *          changed-since-last-push dedup): the push doubles as the token
 *          validity probe, and the 404 path below is the ONLY way the app
 *          learns about an email-link unsubscribe. A dedup cache made that
 *          discovery unreachable (found in the 2026-06-10 e2e test) — the
 *          cost of always pushing is one idempotent ~200-byte POST per visit.
 * Cancel:  POST cancel (row deleted server-side), flip the file's opt-in to
 *          'cancelled' (a status flip, not a delete, so the LWW merge carries
 *          the cancel to every device).
 *
 * All POSTs use the text/plain CORS simple-request protocol (remix-serve
 * can't answer preflights) — same as the Google token exchange.
 */
import {
  computeCurrentReminderSchedule,
  flushRoadmapStore,
  getBackendKind,
  getReminderOptIn,
  getEraseIdentity,
  getLandedReminder,
  getShownErase,
  isKnownMinorNow,
  getEraseObserved,
  setReminderRows,
  stillShown,
} from '../src/lib/roadmap-data';
import type { EraseSeen } from '../src/lib/roadmap-data';
import { DropboxAdapter, GitHubAdapter, GoogleDriveAdapter } from '../src/storage';
import { eraseCancelTransition, toCancel } from './reminders-erase-cancel';
import { cancelProofFor, forgetOwedCancels, oweCancel, post, postCancel, retryOwedCancels } from './reminders-post';
import { cancelReminders, unchangedSince } from './reminders-turn-off';
import { eraseLater } from '@roadmap/health-core/erase-identity';
import { addressKey, rowsOf, shownOptIn } from '@roadmap/health-core/reminder-rows';
import { SHOPIFY_SURFACE } from '../src/lib/build-flags';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../src/lib/storage';
import { Sentry } from '../src/lib/sentry';
import { dropboxConfig } from './dropbox-config';
import { googleDriveConfig } from './google-config';
import type { Backend } from './connect';
import { providerOf, type ReminderBackend } from './providers';
import type { FileReminderOptIn, ReminderTokenRow } from '@roadmap/health-core/roadmap-file';

export { cancelReminders };

/** Set once the provider has NO email to give (a GitHub PAT without the email
 *  permission, a pre-openid Drive grant). That answer won't change on its own,
 *  so auto-enrolment stops asking; the manual toggle still works and asks the
 *  user to type the address once. Never set on a transient failure. */
const AUTO_ENROL_BLOCKED_KEY = 'hr_reminders_autoenrol_blocked';

/** A fresh connect may bring a token that CAN give an email (a new GitHub PAT
 *  with the permission, a new openid Drive grant) — let auto-enrolment ask again. */
export function clearAutoEnrolBlock(): void {
  safeRemoveItem(AUTO_ENROL_BLOCKED_KEY);
}

/** Thrown by the manual path when the provider has no email: the control
 *  answers by showing a one-time typed field — never a silent enrolment. */
export class ReminderEmailNeeded extends Error {
  constructor() {
    super('We could not read the email address on your cloud storage account. Type the address reminders should go to.');
    this.name = 'ReminderEmailNeeded';
  }
}

/** Survives a reload so the enrolment notice isn't lost to one refresh. */
export const ENROL_NOTICE_KEY = 'hr_reminders_notice';

/** Reminders need an account email the browser can read (§10; the provider table says which). */
export function remindersSupported(backend: Backend): backend is ReminderBackend {
  return providerOf(backend)?.reminders === true;
}

type Identity = { provider: 'google-drive'; idToken: string } | { provider: ReminderBackend | 'typed'; email: string };

/**
 * Who the reminders go to, read in the browser (US-17 AC7). Google: a fresh
 * signed ID token (verified server-side; it grants nothing) — or, with none to
 * hand, the remembered address sent as provider 'typed', because on the server
 * 'google-drive' MEANS verified. Dropbox and GitHub: the account email itself.
 * Null = the provider has no email to give (never a transient failure — those
 * throw, and the caller retries).
 */
async function identityFor(backend: ReminderBackend): Promise<Identity | null> {
  switch (backend) {
    case 'google-drive': {
      const drive = new GoogleDriveAdapter(googleDriveConfig());
      const idToken = await drive.getReminderIdToken();
      if (idToken) return { provider: 'google-drive', idToken };
      const email = drive.accountEmail();
      return email ? { provider: 'typed', email } : null;
    }
    case 'dropbox':
      return { provider: 'dropbox', email: await new DropboxAdapter(dropboxConfig()).accountEmail() };
    case 'github': {
      const email = await new GitHubAdapter().accountEmail();
      return email ? { provider: 'github', email } : null;
    }
    default:
      return noReminderLane(backend);
  }
}

/** A provider the table marks `reminders: true` with no lane here fails the
 *  typecheck, rather than borrowing another provider's lookup. */
function noReminderLane(backend: never): never {
  throw new Error(`No reminders lane for ${String(backend)}`);
}

/**
 * True from the moment this page's cloud switch cancels the old row until the
 * new enrolment lands (US-17 AC12). While true, the old token's row is a
 * tombstone the switch owns: a push would refill it, or 404 into a
 * "cancelled" nobody chose. A switch that never cancels holds nothing.
 * SWITCH_CANCELLED_KEY carries the same fact (as the old token) to the next
 * visit, because the tombstone outlives the page; the flag covers a browser
 * whose storage is blocked.
 */
let switchHoldsOldToken = false;
/** Tests only: a fresh page load, without re-importing the module. */
export function resetSwitchHoldForTests(): void { switchHoldsOldToken = false; }
const SWITCH_CANCELLED_KEY = 'hr_reminders_switch_cancelled';

/** The stored object as it was read: absent both times, or the same token's
 *  row by every field the cancel rule reads (status, provider, time, lamport;
 *  `unchangedSince`), so a same-token re-enrolment with a newer stamp counts
 *  as a change (I3). */
function storedAsRead(read: FileReminderOptIn | undefined, now: FileReminderOptIn | undefined): boolean {
  return read === undefined ? now === undefined : now?.token === read.token && unchangedSince(read, now);
}

/** One inbox, however the provider cased or padded it; a missing or blank
 *  address names none, so it is never the same as another (review R4). */
function sameAddress(a: unknown, b: unknown): boolean {
  return typeof a === 'string' && typeof b === 'string' && a.trim() !== '' && addressKey(a) === addressKey(b);
}

export interface OptInResult {
  email: string;
  /** True when an address-lane optin met an ALREADY enrolled address: the
   *  server refreshed its schedule and returned no token (US-17 AC8 — a token
   *  to whoever names an address would be the cancel capability). Nothing was
   *  written to the file. The Google-verified lane always gets its token back,
   *  so it is never `refreshed`. */
  refreshed: boolean;
}

/**
 * Turn reminders on. Returns the email they'll go to.
 *
 * marketingEmail: the OPTIONAL typed marketing opt-in (§10 — email capture is
 * a typed step at the reminders flow, never harvested at cloud-connect). It
 * transits Brad's server straight to Klaviyo and is never stored in the
 * reminder row.
 *
 * email: the typed reminders address, for the one case the provider has none
 * to give (ReminderEmailNeeded on the previous attempt). Manual path only.
 *
 * silent: the US-17 auto-enrolment path (no typed input, no error surfaced).
 * `from` is the file's opt-in when that enrolment began (undefined: no decision).
 * `retired`: a cloud switch's old row, whose server cancel landed; it is
 * written cancelled in the same edit that saves the new token (US-17 AC19).
 */
export async function optInToReminders(
  backend: Backend,
  { marketingEmail, email, silent }: { marketingEmail?: string; email?: string; silent?: { from: FileReminderOptIn | undefined; retired?: ReminderTokenRow } } = {},
): Promise<OptInResult> {
  if (!remindersSupported(backend)) throw new Error('Reminders need connected cloud storage.');
  // US-07 AC6: the plan is built for adults, and so are its reminders.
  if (isKnownMinorNow()) throw new Error('Check-up reminders are for adults aged 18 and over.');
  // The record this enrolment was asked for: a reply landing after an erase
  // the page has shown since is refused, not saved into it (US-16 AC2a).
  const erase = getShownErase();
  const schedule = computeCurrentReminderSchedule();
  const identity: Identity | null = email ? { provider: 'typed', email } : await identityFor(backend);
  if (!identity) {
    if (silent) safeSetItem(AUTO_ENROL_BLOCKED_KEY, '1');
    throw new ReminderEmailNeeded();
  }
  const res = await post({
    op: 'optin',
    ...identity,
    schedule,
    marketingEmail, // optional — JSON.stringify drops it when undefined
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Could not set up reminders (${res.status}).`);
  }
  const reply = (await res.json()) as { token?: string; email: string };
  forgetOwedCancels(); // the row this Turn on refreshed may be one owed a cancel (US-11 AC20, I3)
  if (!reply.token) return { email: reply.email, refreshed: true };
  // The silent path awaited lookups and posts since it read the file, and an
  // erase, a Turn off or another device may have decided meanwhile (US-11 AC4,
  // US-17 AC4). That decision stands: the token is not written, and its row is
  // cancelled so it cannot outlive the decision (not their opt-out, so not
  // counted). A token the file already holds active is theirs: left alone.
  const now = getReminderOptIn();
  const superseded = silent && !storedAsRead(silent.from, now);
  // A token the file already holds active, in any row, is theirs: never
  // cancelled, and its switch marker stays (adversary R1).
  const holdsActive = (optIn: FileReminderOptIn | undefined) => rowsOf(optIn).some((row) => row.status === 'active' && row.token === reply.token);
  const retired = silent?.retired && silent.retired.token !== reply.token ? [{ ...silent.retired, status: 'cancelled' as const }] : [];
  // The record can also refuse the token: it was erased under the page (US-16
  // AC2a). That erase is a decision made meanwhile too, so the row goes.
  const written = !superseded && setReminderRows([...retired, { status: 'active', token: reply.token, email: reply.email, provider: backend }], erase);
  // The verification read can see a newer erase than the working copy (US-11 AC15).
  const supersededByErase = () => {
    const landed = getLandedReminder();
    const newer = [
      { identity: getEraseIdentity(), optIn: getReminderOptIn() },
      ...(landed ? [landed] : []),
    ].filter((copy) => eraseLater(copy.identity, erase));
    return newer.length > 0 && !newer.some((copy) => holdsActive(copy.optIn));
  };
  if (written) {
    // The token must reach the cloud file. A failed save checks too: its device copy's merge may have
    // taken in a newer erase that dropped the token.
    const failed = await flushRoadmapStore().then(() => null, (error: unknown) => ({ error }));
    // reminder_optin is counted by the SERVER when the row lands (every lane).
    if (!supersededByErase()) {
      if (failed) throw failed.error;
      return { email: reply.email, refreshed: false };
    }
  }
  const refused = new Error('Reminder enrolment superseded by a decision made meanwhile.');
  if (!written && holdsActive(now)) throw refused;
  if (!superseded || now?.status !== 'active') safeRemoveItem(SWITCH_CANCELLED_KEY);
  const proof = await cancelProofFor(backend);
  // Check consent again after the proof lookup, just before sending (I3).
  if (written ? !supersededByErase() : holdsActive(getReminderOptIn())) throw refused;
  // Reported by its HTTP status alone, or 'unsent' when no answer came, as the erase's cancel is,
  // and owed: the next app open sends it again (US-11 AC20).
  const status = await postCancel(reply.token, proof).then((res) => (res.ok ? null : String(res.status)), () => 'unsent');
  if (status) Sentry.captureException(new Error(`Superseded reminder row cancel failed (${status}).`), { tags: { area: 'reminders', op: 'superseded-cancel' } });
  if (status) oweCancel(reply.token, backend);
  // A failed save left the token active in the working copy, under the erase it was written for: mark it
  // cancelled there, so a later retry of that save cannot carry it back as live.
  if (written && holdsActive(getReminderOptIn())) setReminderRows([{ status: 'cancelled', token: reply.token, email: reply.email, provider: backend }], erase);
  throw refused;
}

/**
 * Default-on enrolment (US-17 AC1, Brad 2026-08-11): connecting a cloud IS the
 * consent, so reminders start ON and stay on until the user turns them off.
 * A user who reads the notice and clicks away is enrolled — that is the point
 * of an opt-out model, and the reason ~1 person in two months opted in under
 * the old three-barrier flow.
 *
 * Runs once per app load, and does nothing when the file already records a
 * decision: 'active' (enrolled already) or 'cancelled' (AC4 — the user's own
 * opt-out rides the file to every device and must never be undone here).
 * Silent by construction: no popup, and a failure is never surfaced — an
 * enrolment the user didn't ask for must not produce an error they didn't ask
 * for either. The next visit retries, unless the provider has no email to
 * give (then only the manual toggle, which asks for one, can enrol).
 *
 * AC1b is the knowing cost: every cloud-connecting user's due dates + labels +
 * account email now reach the server, where before only explicit opt-ins
 * did. AC5 still holds — no measurement, value or reasoning goes with
 * them, and the visible statement of exactly that ships alongside (AC1).
 */
export async function autoEnrolReminders(backend: Backend): Promise<void> {
  // First, a superseded enrolment's cancel that failed on an earlier visit (US-11 AC20). None is sent on an on-device
  // fallback page: it keeps the cloud as chosen but holds the device record, so the active check would read the wrong one.
  await retryOwedCancels((token) => rowsOf(getReminderOptIn()).some((row) => row.status === 'active' && row.token === token), getBackendKind() === 'cloud');
  // Shopify surface only. The Pages / self-host build is marketed as "no Brad
  // server" and runs uploads + chat on the user's OWN key; enrolling THAT user
  // unprompted would post their account email to Brad's server at page load,
  // which is the one thing they chose that build to avoid. They keep the manual
  // toggle. (Also: trackProductEvent no-ops off-Shopify, so a Pages opt-out
  // would be invisible to the very ratio this decision reverts on.)
  if (!SHOPIFY_SURFACE) return;
  if (!remindersSupported(backend)) return; // AC6: no cloud → no account email → never enrolled
  if (safeGetItem(AUTO_ENROL_BLOCKED_KEY)) return;
  if (isKnownMinorNow()) return; // US-07 AC6: never enrol a known minor

  const optIn = getReminderOptIn();
  // The erase the opt-in was read under: the provider sync below writes under it, or not at all (US-16 AC2a).
  const erase = getShownErase();
  if (optIn?.status === 'cancelled') return; // AC4 — their decision, on every device, forever
  if (optIn?.status === 'active' && optIn.provider === backend) return;

  try {
    if (optIn?.status === 'active') {
      // Switched clouds, same address (AC12): rows are keyed by email, so the
      // old token still owns the one row there is. Cancelling it and opting in
      // again only gets a tokenless `refreshed`, and the file never moves on.
      const identity = await identityFor(backend);
      // The lookup awaited: an erase, a toggle-off or another device may have
      // changed the opt-in meanwhile. Act only on the one we read.
      const current = getReminderOptIn();
      if (!current || !storedAsRead(optIn, current)) return;
      // Drive's identity carries an ID token, not an address; its account email is local.
      const address = identity && 'email' in identity ? identity.email
        : backend === 'google-drive' ? new GoogleDriveAdapter(googleDriveConfig()).accountEmail() : null;
      if (address && sameAddress(address, current.email)) {
        setReminderRows([{ ...current, provider: backend }], erase);
        await flushRoadmapStore();
        return;
      }
      // The new cloud gives no address yet: keep the old row and its reminders
      // (the control still reads "on → old address") rather than cancel a row
      // nothing can replace. The next visit tries again.
      if (!identity) return;
      // Switched clouds (Drive → Dropbox): the live row points at the account
      // they left, so reminders would keep going to an inbox they no longer read
      // — and the fresh enrolment below can't replace it, because rows are keyed
      // by email. Drop it first. Deliberately NOT cancelReminders(): a storage
      // switch is not a user opting out, and must not be counted as one.
      // A refused cancel stops here: enrolling now would write the new token
      // over the old one, the only key to that row. The file keeps the old
      // opt-in, so the next visit on the new cloud tries the cancel again.
      // An earlier visit's cancel of this token already landed: a refused retry
      // proves nothing about the row, so that marker stays.
      const proof = await cancelProofFor(optIn.provider);
      // I3: decided after the proof, from the opt-in standing now: a change made meanwhile stands.
      if (!storedAsRead(optIn, getReminderOptIn()) || !stillShown(erase)) return;
      const cancelledBefore = safeGetItem(SWITCH_CANCELLED_KEY) === optIn.token;
      switchHoldsOldToken = true;
      safeSetItem(SWITCH_CANCELLED_KEY, optIn.token);
      const res = await postCancel(optIn.token, proof);
      if (!res.ok) {
        switchHoldsOldToken = cancelledBefore; // otherwise the old row is still live: pushes may carry on
        if (!cancelledBefore) safeRemoveItem(SWITCH_CANCELLED_KEY);
        // The status code only: no address, no schedule (CLAUDE.md telemetry rule).
        const refused = new Error(`Old reminder row cancel failed (${res.status}).`);
        Sentry.captureException(refused, { tags: { area: 'reminders', op: 'switch-cancel' } });
        throw refused;
      }
    }
    // The old row is off on the server: the edit that saves the new token writes it cancelled.
    const retired = optIn?.status === 'active' ? optIn : undefined;

    // An already-enrolled address (token lost with the file, or enrolled from
    // another lane) is refreshed server-side and nothing is written here —
    // there is no enrolment to announce, and the next visit refreshes again.
    // After a switch's cancel the file keeps the old opt-in until a new token
    // lands, so pushReminderSchedule holds off, on this visit and the next
    // (SWITCH_CANCELLED_KEY), and no 404 can mark it cancelled.
    if ((await optInToReminders(backend, { silent: { from: optIn, retired } })).refreshed) return;
    switchHoldsOldToken = false; // the new token is in the file
    safeRemoveItem(SWITCH_CANCELLED_KEY);
    try { sessionStorage.setItem(ENROL_NOTICE_KEY, '1'); } catch { /* the live event still fires */ }
    window.dispatchEvent(new Event('hr:reminders-changed'));  // re-render the control
    window.dispatchEvent(new Event('hr:reminders-enrolled')); // show the one-time notice
  } catch (error) {
    console.warn('Reminder auto-enrolment deferred to the next visit', error);
  } finally {
    // The marker only guards an ACTIVE opt-in. Once the file holds none (an
    // erase or a toggle-off landed during this run, whatever the enrolment
    // answered), it goes; only a cancel still owed (US-11 AC20) stays.
    if (getReminderOptIn()?.status !== 'active') safeRemoveItem(SWITCH_CANCELLED_KEY);
  }
}

/**
 * Erase teardown in two phases (US-17 AC1b; US-11 AC4c, lead S59). The row is
 * tombstoned, or deleted outright when a Google ID token proves the inbox,
 * because a bare token's delete re-opened the plan-ready email to every
 * optin→cancel→optin cycle (amended 2026-09-10).
 * This prepare runs inside the erase, before the swap, because the erased
 * file holds no token: it reads the opt-in and fetches the proof, and sends
 * and logs nothing. The commit it returns runs only once the erased copy
 * stands (deleteUserData), so a refused erase cancels nothing. It leaves with
 * keepalive and the proof in hand, so it stays a delete. A refused cancel is
 * reported by its status alone; no retry, the token is gone.
 *
 * What the erase saw is the record session's observed set (I1), handed to the
 * commit after the save: every row seen in any copy or merge from the erase's
 * start, so a token merged in while the prepare waits on the proof or the chat
 * erase is cancelled too. The commit decides from the freshest rows, in one
 * synchronous step, and sends every cancel at once (I3). A Drive row's cancel
 * carries the proof, whatever the token order; another provider's goes bare, a
 * tombstone that stops the emails (state: reminders-erase-cancel.ts). The proof
 * stays in memory only, for the erase's span.
 *
 * Not counted as an opt-out: they erased everything, they didn't judge
 * reminders. Registered as a hook by the standalone entry, because `src/`
 * (where the store lives) must never import `standalone/`.
 */
export async function cancelRemindersForErase(): Promise<(seen?: EraseSeen) => Promise<void>> {
  // This erase's teardown, held in its own closure only (review R4).
  let teardown = eraseCancelTransition({ kind: 'done' }, { type: 'prepared' });
  try {
    // A Drive row the erase has observed so far gets the proof, whatever the token order, fetched
    // before the swap so the commit leaves at once (reviews R2, R3).
    const drive = rowsOf(getEraseObserved() ?? getReminderOptIn()).some((row) => row.status === 'active' && row.provider === 'google-drive');
    teardown = eraseCancelTransition(teardown, { type: 'proved', proof: drive ? await cancelProofFor('google-drive') : null });
  } catch {
    teardown = eraseCancelTransition(teardown, { type: 'failed' }); // what failed may quote the token or proof: nothing of it is kept
  }
  // `seen.observed`: the erase's observed set; `seen.landed`: the copy that took its write (US-11 AC15).
  return async ({ observed, landed }: EraseSeen = { observed: undefined, landed: undefined }) => {
    // An erase leaves no switch marker on the device; a cancel still owed (US-11 AC20) stays until it lands.
    safeRemoveItem(SWITCH_CANCELLED_KEY);
    const held = teardown;
    teardown = eraseCancelTransition(teardown, { type: 'committed' });
    // I3: decided here, from the rows standing now, and every cancel leaves in this task, keepalive,
    // so a tab closed after the first still sent the rest; past the route's per-address rate the
    // rest are refused and reported (US-11 AC15).
    const rows = held.kind === 'ready' ? toCancel(observed, [landed, getReminderOptIn()]) : [];
    const proof = held.kind === 'ready' ? held.proof : null;
    const failed = held.kind === 'unprepared' ? ['unprepared'] : await Promise.all(rows.map(
      (row) => postCancel(row.token, row.provider === 'google-drive' ? proof : null, true)
        .then((res) => (res.ok ? null : String(res.status)), () => 'unsent'),
    ));
    for (const status of failed) {
      if (status) Sentry.captureException(new Error(`Reminder row delete failed (${status}).`), { tags: { area: 'reminders', op: 'erase-cancel' } });
    }
  };
}

/**
 * Push the current schedule to the server. Fire-and-forget (reminders are
 * never allowed to break the core app). A 404 means the user unsubscribed
 * from an email link — flip the stale opt-in to cancelled so the UI offers
 * reminders again (and the cancel syncs to their other devices).
 */
export async function pushReminderSchedule(backend: Backend, keepalive = false): Promise<void> {
  // The shown row: the newest active one (US-17 AC19). Only its token is pushed.
  const optIn = shownOptIn({ reminderOptIn: getReminderOptIn() });
  // The erase the opt-in was read under: a 404's clean-up writes under it, or not at all (US-16 AC2a).
  const erase = getShownErase();
  if (optIn?.status !== 'active') return;
  // US-07 AC6: a known minor is due nothing, and the server fills any pushed
  // schedule with its annual check-in. So a row enrolled earlier is turned
  // off instead, for good (AC4), and not counted as their opt-out. A failure
  // is never reported: only a minor reaches it, so a Sentry event would be
  // age data. The next visit retries.
  if (isKnownMinorNow()) {
    try {
      await cancelReminders({ count: false, keepalive });
      window.dispatchEvent(new Event('hr:reminders-changed'));
    } catch { /* retried next visit */ }
    return;
  }
  // A cloud switch in this browser cancelled the old row, on this visit or an
  // earlier one, and its enrolment has not landed (US-17 AC12): a push could
  // refill the tombstone, or 404 into a "cancelled" the user never chose. A
  // switch that never cancelled holds nothing, so the old row keeps its
  // schedule current. A 404 on a token the switch cancelled is that
  // tombstone, not an email-link unsubscribe.
  const cancelledBySwitch = safeGetItem(SWITCH_CANCELLED_KEY) === optIn.token;
  if ((switchHoldsOldToken || cancelledBySwitch) && optIn.provider !== backend) return;
  try {
    const res = await post(
      { op: 'update', token: optIn.token, schedule: computeCurrentReminderSchedule() },
      keepalive,
    );
    // A 404 is about the token this push carried, and only that token's row
    // goes off. If that row has moved on meanwhile (a switch, an erase, a
    // toggle), or a switch cancelled this token while the request was in
    // flight, it says nothing about the current one (Codex R1, 2026-10-14).
    if (res.status === 404 && !cancelledBySwitch && safeGetItem(SWITCH_CANCELLED_KEY) !== optIn.token
      && unchangedSince(optIn, getReminderOptIn())) {
      setReminderRows([{ ...optIn, status: 'cancelled' }], erase);
      window.dispatchEvent(new Event('hr:reminders-changed'));
    }
  } catch (error) {
    console.warn('Reminder schedule push failed (will retry next visit)', error);
    Sentry.captureException(error, { tags: { area: 'reminders', op: 'push-schedule' } });
  }
}
