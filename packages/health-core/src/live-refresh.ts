/**
 * How an open page keeps up with a record something else is writing (US-34),
 * shared by the web widget and the iPhone app (ios/architecture.md D4). The
 * client tells it when the page shows (`visible`) and hides (`hidden`); the
 * store's own change signal (`host.watch`) tells it when something changed.
 * No DOM and no Node: engine-portability.test.ts checks.
 *
 * The provider's change signal where there is one, plus the moments a user
 * comes back to the page. A store with no signal keeps the minute poll; one
 * with a signal does not need it, and paying for it anyway would be a round
 * trip a second apart from a push that already happened. A hidden page
 * watches and polls nothing — it has no screen to keep up to date, and a
 * phone left on a background page would spend the day holding a connection
 * open. Its return catches up on what it missed. The device tier's signal
 * holds no connection, so a hidden page keeps it and reads nothing; its
 * return re-reads only when the stored revision moved since this page last
 * read or wrote it, so a lone page never re-reads at all.
 *
 * The same moments retry a failed cloud save (US-09 AC30): the page showing
 * again and the device coming back online, at most once a minute per page.
 * The minute poll never retries. The device tier never does: a full or
 * blocked store does not heal when the network comes back.
 */
import type { RecordHost } from './record-host';
import { REMOTE_POLL_MS, REMOTE_THROTTLE_MS, type RecordSession } from './record-session';
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import { SchemaTooNewError } from './migrate';
import type { SaveRetry } from './save-retry-words';

/** At most one retry of a failed save per this long, per page (US-09 AC30). */
export const SAVE_RETRY_MS = 60_000;

export interface LiveRefreshOptions {
  /** Re-read the record and merge it in (the store's refreshFromRemote). */
  reread(): Promise<unknown>;
  /** Whether the page is on screen now. Asked at each decision, never cached. */
  isVisible(): boolean;
}

// US-34 AC15. A new notice takes precedence over a retry.
type ReadState =
  | { kind: 'quiet' }
  | { kind: 'waiting'; wait: number; attempt: number }
  | { kind: 'reading'; attempt: number }
  | { kind: 'owed' } // Still reading. One more read follows.
  | { kind: 'draining' }; // Hidden or stopped. The read still has to finish.
type ReadEvent = { wait: number } | { remaining: number; retry?: boolean } | 'due' | 'clear' | 'discard';
const quiet: ReadState = { kind: 'quiet' };

function requestRead(wait: number): ReadState {
  return wait > 0 ? { kind: 'waiting', wait, attempt: 0 } : { kind: 'reading', attempt: 0 };
}

export function transition(state: ReadState, event: ReadEvent): ReadState {
  if (event === 'discard') return quiet;
  if (typeof event === 'object' && 'remaining' in event) {
    if (state.kind === 'owed') return requestRead(event.remaining);
    if (state.kind === 'reading' && event.retry && state.attempt < 3) {
      return { kind: 'waiting', wait: REMOTE_THROTTLE_MS * 2 ** state.attempt, attempt: state.attempt + 1 };
    }
    return quiet;
  }
  if (state.kind === 'reading' || state.kind === 'owed' || state.kind === 'draining') {
    return event === 'clear' ? { kind: 'draining' } : { kind: 'owed' };
  }
  if (event === 'clear') return quiet;
  if (event === 'due') return state.kind === 'waiting' ? { kind: 'reading', attempt: state.attempt } : quiet;
  if (state.kind === 'waiting' && state.attempt === 0) return state;
  return requestRead(event.wait);
}

function canRetryRead(error: unknown): boolean {
  if (error instanceof SchemaTooNewError) return false;
  if (!(error instanceof StorageError)) return true;
  const { reason } = error;
  return reason !== 'reconnect' && reason !== 'auth' && reason !== 'forbidden' && reason !== 'not-found';
}

export class LiveRefresh {
  private stopWatch: (() => void) | null = null;
  private read: ReadState = quiet;
  private readTimer: unknown;
  /** When the page last hid. A re-read before then cannot have seen what the
   *  hidden page missed. */
  private hiddenAt = 0;
  private poll: unknown = null;
  private running = false;
  /** When this page's last retry started a pass, on the host clock. */
  private lastRetry = -Infinity;

  constructor(
    private readonly session: RecordSession,
    private readonly host: RecordHost,
    private readonly opts: LiveRefreshOptions,
  ) {}

  /** Begin: the poll for a store with no change signal, and the signal itself
   *  (on the device tier even while hidden, as it holds no connection). */
  start(): void {
    this.running = true;
    if (!this.host.watch) this.schedulePoll();
    if (this.host.tier === 'device' || this.opts.isVisible()) this.startWatch();
  }

  stop(): void {
    this.running = false;
    if (this.poll !== null) this.host.timers.clear(this.poll);
    this.poll = null;
    this.updateRead('clear');
    this.stopWatch?.();
    this.stopWatch = null;
  }

  /** The page shows again, or is still showing (a focus): retry a failed
   *  save, then catch up. A retry that starts a pass makes the re-read stand
   *  aside (writePending). */
  visible(): void {
    this.retryIfDue('focus');
    this.catchUp();
  }

  /** The device is back online: retry a failed save, whatever the page's
   *  visibility; catch up as a return does only while it shows. */
  online(): void {
    this.retryIfDue('online');
    if (this.opts.isVisible()) this.catchUp();
  }

  /** Catch up on what the page missed (a return, or a poll tick). */
  private catchUp(): void {
    this.startWatch();
    const sync = this.host.sync;
    if (sync && sync.revision(ROADMAP_FILE_NAME) === this.session.seenRevision) return;
    // A read in flight began after the last return (hiding drains it), so it is this return's read: a second
    // signal for the same return (focus beside visibilitychange) owes nothing. Only a change signal does.
    if (this.read.kind === 'reading' || this.read.kind === 'owed') return;
    // A return waits out the throttle. A focus can leave a pending timer alone.
    if (this.session.lastRefreshAt <= this.hiddenAt) this.updateRead({ wait: this.waitForRead() });
    else if (this.read.kind !== 'waiting' || this.waitForRead() <= 0) this.updateRead({ wait: 0 });
  }

  /** The page went off screen. */
  hidden(): void {
    if (this.host.tier !== 'device') {
      this.stopWatch?.();
      this.stopWatch = null;
    }
    // No read while hidden, a queued one included: it would move the
    // throttle on, and the return's catch-up would be dropped (US-34 AC6).
    this.updateRead('clear');
    this.hiddenAt = this.host.clock.now();
  }

  /** The store says the record changed. */
  pushed(): void {
    if (this.running && this.opts.isVisible()) this.updateRead({ wait: this.waitForRead() });
  }

  private waitForRead(): number {
    return REMOTE_THROTTLE_MS - (this.host.clock.now() - this.session.lastRefreshAt);
  }

  private updateRead(event: ReadEvent): void {
    const next = transition(this.read, event);
    if (next === this.read) return;
    if (this.read.kind === 'waiting') this.host.timers.clear(this.readTimer);
    this.read = next;
    if (next.kind === 'waiting') {
      this.readTimer = this.host.timers.set(() => {
        if (this.read === next) this.updateRead(this.opts.isVisible() ? 'due' : 'clear');
      }, next.wait);
    } else if (next.kind === 'reading') {
      void this.opts.reread().then(
        () => this.settleRead(false),
        (error) => this.settleRead(canRetryRead(error)),
      );
    }
  }

  private settleRead(retry: boolean): void {
    // Measure the remaining throttle now. The read itself may have outlasted it.
    this.updateRead(this.opts.isVisible()
      ? { remaining: this.waitForRead(), retry: retry && this.host.tier === 'cloud' && !!this.host.watch }
      : 'discard');
  }

  /** Retry a failed save, on the cloud tier, unless a retry started a pass
   *  in the last minute. Only one that started a pass counts: a session with
   *  nothing owed answers null and holds off nothing. Reports how it ended. */
  private retryIfDue(trigger: SaveRetry['trigger']): void {
    if (this.host.tier !== 'cloud' || this.host.clock.now() - this.lastRetry < SAVE_RETRY_MS) return;
    const run = this.session.retry();
    if (!run) return;
    this.lastRetry = this.host.clock.now();
    void run.then((landed) => this.host.saveRetried?.({ trigger, outcome: landed ? 'landed' : 'failed' })).catch(() => {});
  }

  private startWatch(): void {
    if (!this.host.watch || this.stopWatch) return;
    this.stopWatch = this.host.watch(() => this.pushed());
  }

  /** The minute poll, one timer at a time: a tick asks where the page is. */
  private schedulePoll(): void {
    this.poll = this.host.timers.set(() => {
      this.poll = null;
      try {
        if (this.opts.isVisible()) this.catchUp(); // never a retry (US-09 AC30)
        else this.hidden();
      } finally {
        // A tick that throws (a host's revision read, say) must not end the poll.
        if (this.running) this.schedulePoll();
      }
    }, REMOTE_POLL_MS);
  }
}
