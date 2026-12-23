import { InboxSession, type InboxPorts } from '@roadmap/health-core/inbox-session';
import { inboxView, localInboxView } from '@roadmap/health-core/inbox-view';
import { listInbox, downloadInbox, createInbox } from '@roadmap/health-core/dropbox-inbox';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { UnitSystem } from '@roadmap/health-core/units';
import { trackProductEvent } from '../lib/server-api';
import { sha256Hex } from '../lib/archive-payloads';
import { reviewWindow } from '../lib/inbox-review';
import { readInbox } from '../lib/upload-effects';
import { hasInbox, inboxDevice } from './inbox-device';
import { inboxSource, onInboxEnd } from './inbox-lifetime';
import { subscribeSignIn } from './sign-in-state';

interface Source {
  connected(): boolean;
  account(): string | null;
  identify(): Promise<string | null>;
  token(): Promise<string>;
  refresh(): Promise<boolean>;
  record(): RoadmapFile;
}

export function webPorts(source: Source, units: () => UnitSystem): InboxPorts {
  const live = () => {
    const account = source.connected() && source.account();
    return account ? { account, record: source.record() } : null;
  };
  const token = async (account: string) => {
    const value = await source.token();
    if (live()?.account !== account) throw Error();
    return value;
  };
  return {
    ...inboxDevice, live, platform: 'web', now: () => new Date().toISOString(),
    usage: trackProductEvent,
    create: async account => createInbox(await token(account)),
    list: async (account, cursor) => listInbox(await token(account), cursor),
    download: async (account, id, rev) => downloadInbox(await token(account), id, rev),
    hash: data => sha256Hex(new Uint8Array(data).buffer),
    async read(account, file, original, options) {
      if (live()?.account !== account || !options.current()) return { failure: 'dropped' };
      return readInbox(units(), file, original, options);
    },
    async exclusive(work) {
      if (!navigator.locks) { await work(); return true; }
      return navigator.locks.request('health-plan-inbox', { ifAvailable: true }, async lock => {
        if (!lock) return false;
        await work();
        return true;
      });
    },
    openReview: () => false,
    discardReview: () => reviewWindow.discard?.(),
  };
}

type Command = Parameters<InboxSession['run']>[0];
export class InboxController {
  readonly io: InboxPorts;
  private session: InboxSession;
  private listeners = new Set<() => void>();
  private local?: Promise<boolean>;
  private start?: Promise<void>;
  private generation = 0;
  private version = 0;
  pending = false;
  view = inboxView({ phase: 'loading' });

  constructor(private source: Source, units: () => UnitSystem) {
    this.io = webPorts(source, units);
    this.io.changed = () => this.draw();
    this.io.openReview = (event, originals) =>
      reviewWindow.open?.(event, originals, answer => void this.run(answer)) ?? false;
    this.session = new InboxSession(this.io);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.version;
  private draw(view = inboxView(this.session.snapshot)) {
    this.view = view;
    this.version++;
    this.listeners.forEach(fn => fn());
  }

  mount = (place: 'settings' | 'picker' | 'plan') => {
    const changed = () => {
      if (this.visible()) return this.draw(this.view);
      this.generation++;
      this.io.discardReview();
      this.draw(inboxView({ phase: 'loading' }));
    };
    const leave = subscribeSignIn(changed);
    window.addEventListener('storage', changed);
    onInboxEnd(this.end);
    if (this.visible()) {
      this.local ??= this.inspect();
      if (place === 'plan') this.start ??= this.local.then(async enabled => {
        if (enabled && this.visible() && this.session.snapshot.phase === 'loading') await this.run('open', true);
      });
    }
    return () => { leave(); window.removeEventListener('storage', changed); };
  };

  private async inspect() {
    try {
      const enabled = await hasInbox();
      this.draw(localInboxView(enabled));
      return enabled;
    } catch {
      // Nobody is known to have turned it on, so only Settings says so.
      this.draw({ ...inboxView({ phase: 'loadFailed' }), line: null });
      return false;
    }
  }

  end = async (reason: 'off' | 'logout' | 'erase') => {
    this.generation++;
    const task = this.session.end(reason);
    this.draw();
    await task;
    this.draw();
  };

  visible = () => this.source.connected();

  // quiet: the check on each page load. Being offline then is not news about the Inbox.
  run = async (command: Command, quiet = false) => {
    if (this.pending) return;
    this.pending = true;
    this.draw(this.view);
    const generation = this.generation;
    const active = () => generation === this.generation && this.visible();
    try {
      if (command === 'open' && this.view.settings.checked === null && !await this.inspect()) return;
      if ((command === 'open' && this.session.snapshot.phase !== 'clearFailed') || command === 'enable') {
        if (!active() || !await this.source.refresh() || !active() || !await this.source.identify()) throw Error();
        if (!active()) return;
        if (command === 'enable') {
          this.session = new InboxSession(this.io);
          await this.session.run('open');
        }
      }
      await this.session.run(command);
      if (active()) this.view = inboxView(this.session.snapshot);
    } catch {
      if (active()) this.view = quiet ? localInboxView(true) : inboxView({ phase: 'loadFailed' });
    } finally {
      this.pending = false;
      this.draw(this.view);
    }
  };
}

let page: { controller: InboxController; units: UnitSystem; source: ReturnType<typeof inboxSource> } | undefined;

export function pageInbox(units: UnitSystem) {
  const source = inboxSource();
  if (!source) return null;
  const { adapter } = source;
  if (!page || page.source !== source) {
    const controller = new InboxController({
      account: adapter.account, token: adapter.token, identify: adapter.identify,
      connected: () => inboxSource() === source,
      refresh: () => source.store.refreshInbox(), record: () => source.store.file,
    }, () => page!.units);
    page = { controller, units, source };
  }
  page.units = units;
  return page.controller;
}
