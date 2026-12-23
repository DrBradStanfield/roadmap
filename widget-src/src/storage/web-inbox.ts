import type { InboxPorts } from '@roadmap/health-core/inbox-session';
import { InboxController as SharedInbox, type InboxSource } from '@roadmap/health-core/inbox-controller';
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

interface Source extends InboxSource {
  account(): string | null;
  token(): Promise<string>;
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

export class InboxController extends SharedInbox {
  private local?: Promise<boolean>;
  private start?: Promise<void>;

  constructor(source: Source, units: () => UnitSystem) {
    super(webPorts(source, units), source, hasInbox);
    this.io.openReview = (event, originals) =>
      reviewWindow.open?.(event, originals, answer => void this.run(answer)) ?? false;
  }

  mount = (place: 'settings' | 'picker' | 'plan') => {
    const changed = () => { if (this.visible()) this.draw(this.view); else this.forget(); };
    const leave = subscribeSignIn(changed);
    window.addEventListener('storage', changed);
    onInboxEnd(this.end);
    if (this.visible()) {
      this.local ??= this.inspect();
      if (place === 'plan') this.start ??= this.local.then(async enabled => {
        if (enabled && this.phase === 'loading') await this.auto();
      });
    }
    return () => { leave(); window.removeEventListener('storage', changed); };
  };

  visible = () => this.source.connected();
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
      refresh: () => source.store.refreshSaved(), record: () => source.store.file,
    }, () => page!.units);
    page = { controller, units, source };
  }
  page.units = units;
  return page.controller;
}
