import type { InboxState } from './cloud-inbox';
import { InboxSession, type InboxPorts } from './inbox-session';
import { inboxView } from './inbox-view';

export interface InboxSource {
  connected(): boolean;
  /** The record's own answer, known offline too. */
  setting(): boolean | null | undefined;
  refresh(): Promise<boolean>;
  identify(): Promise<string | null>;
}
export type InboxCommand = Parameters<InboxSession['run']>[0];
const waits = (command: InboxCommand) => typeof command !== 'string' || ['closed', 'declined', 'enable'].includes(command);

export class InboxController {
  private session: InboxSession;
  private listeners = new Set<() => void>();
  private running?: Promise<void>;
  private generation = 0;
  private version = 0;
  view: ReturnType<typeof inboxView>;

  constructor(readonly io: InboxPorts, protected source: InboxSource) {
    io.changed = this.refreshed;
    this.session = this.fresh();
    this.view = this.viewOf({ phase: 'loading' });
  }

  private viewOf = (state: InboxState = this.session.snapshot) => inboxView(state, this.source.connected() ? this.source.setting() : undefined);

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
  protected draw(view = this.viewOf()) {
    this.view = view;
    this.version++;
    this.listeners.forEach(fn => fn());
  }

  refreshed = () => this.draw();
  auto = () => this.io.platform === 'phone' && this.source.setting() === false ? Promise.resolve() : this.run('open', true);

  /** The connection went. The list stays for the next one. */
  forget = () => {
    this.generation++;
    this.running = undefined;
    this.io.discardReview();
    this.session = this.fresh();
    this.draw();
  };

  end = async (reason: 'off' | 'logout' | 'erase') => {
    const generation = ++this.generation;
    if (reason === 'off' && !this.io.live()) await this.source.identify().catch(() => null);
    if (generation !== this.generation) return;
    const task = this.session.end(reason);
    this.draw();
    await task;
    this.draw();
  };

  /** One command at a time. How a review ended and Agree wait their turn. Anything else pressed meanwhile is dropped. */
  run = async (command: InboxCommand, quiet = false): Promise<void> => {
    if (!waits(command) && (this.running || command === 'open' && this.phase === 'reviewing')) return;
    const before = this.running, work = before ? before.then(() => this.perform(command, quiet)) : this.perform(command, quiet);
    const mine = this.running = work.finally(() => {
      if (this.running !== mine) return;
      this.running = undefined;
      this.draw(this.view);
    });
    this.draw();
    return mine;
  };

  private async perform(command: InboxCommand, quiet: boolean) {
    const generation = this.generation;
    const active = () => generation === this.generation && this.source.connected();
    try {
      if ((command === 'open' && this.phase !== 'clearFailed') || command === 'enable') {
        if (!active() || !await this.source.refresh() || !active() || !await this.source.identify()) throw Error();
        if (!active()) return;
        if (command === 'open' && this.phase === 'stopped') this.session = this.fresh();
        if (this.phase === 'loading' && (command === 'enable' || !quiet && !this.view.settings.checked)) await this.session.run('open');
        if (command === 'open' && !quiet && this.phase === 'off') command = 'switch';
      }
      await this.session.run(command);
      if (active()) this.view = this.viewOf();
    } catch {
      if (active()) this.view = quiet ? this.viewOf() : this.viewOf({ phase: 'loadFailed' });
    }
  }
}
