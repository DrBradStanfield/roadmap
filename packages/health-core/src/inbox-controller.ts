import { InboxSession, type InboxPorts } from './inbox-session';
import { inboxView, localInboxView } from './inbox-view';

export interface InboxSource {
  connected(): boolean;
  /** True once the record holds everything saved here and in the cloud. */
  refresh(): Promise<boolean>;
  identify(): Promise<string | null>;
}
export type InboxCommand = Parameters<InboxSession['run']>[0];
const ends = (command: InboxCommand) => typeof command !== 'string' || command === 'closed' || command === 'declined';

export class InboxController {
  private session: InboxSession;
  private listeners = new Set<() => void>();
  private running?: Promise<void>;
  private generation = 0;
  private version = 0;
  view = inboxView({ phase: 'loading' });

  constructor(readonly io: InboxPorts, protected source: InboxSource,
    /** Whether this device holds a list. Never asks the cloud. */
    private kept: () => Promise<boolean>) {
    io.changed = () => this.draw();
    this.session = this.fresh();
  }

  /** A replaced session sees no account, so whatever it was doing stops. */
  private fresh() {
    const io: InboxPorts = Object.create(this.io, { live: { value: () => this.session === session ? this.io.live() : null } });
    const session: InboxSession = new InboxSession(io);
    return session;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.version;
  get pending() { return !!this.running; }
  get phase() { return this.session.snapshot.phase; }
  protected draw(view = inboxView(this.session.snapshot)) {
    this.view = view;
    this.version++;
    this.listeners.forEach(fn => fn());
  }

  protected async inspect() {
    try {
      const enabled = await this.kept();
      this.draw(localInboxView(enabled));
      return enabled;
    } catch {
      // Nobody is known to have turned it on, so only Settings says so.
      this.draw({ ...inboxView({ phase: 'loadFailed' }), line: null });
      return false;
    }
  }

  /** The check the app makes by itself. Being offline then is not news about the Inbox. */
  auto = async () => {
    if (!this.source.connected()) return;
    if (this.view.settings.checked === null) await this.inspect();
    if (this.view.settings.checked) await this.run('open', true);
  };

  /** The connection went. The list stays for the next one. */
  forget = () => {
    this.generation++;
    this.running = undefined;
    this.io.discardReview();
    this.session = this.fresh();
    this.draw();
  };

  end = async (reason: 'off' | 'logout' | 'erase') => {
    this.generation++;
    const task = this.session.end(reason);
    this.draw();
    await task;
    this.draw();
  };

  /** One command at a time. How a review ended waits its turn. Anything else pressed meanwhile is dropped. */
  run = async (command: InboxCommand, quiet = false): Promise<void> => {
    if (!ends(command) && (this.running || command === 'open' && this.phase === 'reviewing')) return;
    const before = this.running, work = before ? before.then(() => this.perform(command, quiet)) : this.perform(command, quiet);
    const mine = this.running = work.finally(() => {
      if (this.running !== mine) return;
      this.running = undefined;
      this.draw(this.view);
    });
    this.draw(this.view);
    return mine;
  };

  private async perform(command: InboxCommand, quiet: boolean) {
    const generation = this.generation;
    const active = () => generation === this.generation && this.source.connected();
    try {
      if (command === 'open' && this.view.settings.checked === null && !await this.inspect()) return;
      if ((command === 'open' && this.phase !== 'clearFailed') || command === 'enable') {
        if (!active() || !await this.source.refresh() || !active() || !await this.source.identify()) throw Error();
        if (!active()) return;
        if (command === 'enable') {
          this.session = this.fresh();
          await this.session.run('open');
        }
      }
      await this.session.run(command);
      if (active()) this.view = inboxView(this.session.snapshot);
    } catch {
      const s = this.session.snapshot;
      if (active()) this.view = !quiet ? inboxView({ phase: 'loadFailed' }) : 'book' in s ? inboxView(s) : localInboxView(true);
    }
  }
}
