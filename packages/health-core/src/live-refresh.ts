import type { RecordHost } from './record-host';
import { REMOTE_POLL_MS, REMOTE_THROTTLE_MS, type RecordSession } from './record-session';
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import { SchemaTooNewError } from './migrate';
import type { SaveRetry } from './save-retry-words';

export const SAVE_RETRY_MS = 60_000;

export interface LiveRefreshOptions {
  // Re-read the record and merge it in.
  reread(): Promise<unknown>;
  // Check visibility at each decision. Never cache it.
  isVisible(): boolean;
}

// A new notice takes precedence over a retry.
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
  // A read before the page last hid cannot have seen what it missed.
  private hiddenAt = 0;
  private poll: unknown = null;
  private running = false;
  // When this page's last retry started a pass, on the host clock.
  private lastRetry = -Infinity;

  constructor(
    private readonly session: RecordSession,
    private readonly host: RecordHost,
    private readonly opts: LiveRefreshOptions,
  ) {}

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

  // Retry before catching up so a started save makes the re-read stand aside.
  visible(): void {
    this.retryIfDue('focus');
    this.catchUp();
  }

  online(): void {
    this.retryIfDue('online');
    if (this.opts.isVisible()) this.catchUp();
  }

  private catchUp(): void {
    this.startWatch();
    const sync = this.host.sync;
    if (sync && sync.revision(ROADMAP_FILE_NAME) === this.session.seenRevision) return;
    // During a read, only a change signal calls for another read.
    if (this.read.kind === 'reading' || this.read.kind === 'owed') return;
    if (this.session.lastRefreshAt <= this.hiddenAt) this.updateRead({ wait: this.waitForRead() });
    else if (this.read.kind !== 'waiting' || this.waitForRead() <= 0) this.updateRead({ wait: 0 });
  }

  hidden(): void {
    // Keep the device tier watch while hidden. It holds no connection.
    if (this.host.tier !== 'device') {
      this.stopWatch?.();
      this.stopWatch = null;
    }
    // No read while hidden, a queued one included. It would advance the throttle
    // and the return's catch-up would be dropped.
    this.updateRead('clear');
    this.hiddenAt = this.host.clock.now();
  }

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

  // Only a retry that started a pass counts. A null result holds off nothing.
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

  private schedulePoll(): void {
    this.poll = this.host.timers.set(() => {
      this.poll = null;
      try {
        if (this.opts.isVisible()) this.catchUp(); // The minute poll never retries a failed save.
        else this.hidden();
      } finally {
        // A tick that throws must not end the poll.
        if (this.running) this.schedulePoll();
      }
    }, REMOTE_POLL_MS);
  }
}
