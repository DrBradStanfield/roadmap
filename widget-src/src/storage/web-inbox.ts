import type { InboxPorts } from '@roadmap/health-core/inbox-session';
import { InboxController as SharedInbox, type InboxSource } from '@roadmap/health-core/inbox-controller';
import { inboxView } from '@roadmap/health-core/inbox-view';
import { dropboxInbox } from '@roadmap/health-core/dropbox-inbox';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import type { UnitSystem } from '@roadmap/health-core/units';
import { trackProductEvent } from '../lib/server-api';
import { sha256Hex } from '../lib/archive-payloads';
import { reviewWindow } from '../lib/inbox-review';
import { readInbox } from '../lib/upload-effects';
import { inboxDevice } from './inbox-device';
import { inboxSource, onInboxEnd } from './inbox-lifetime';
import { REMOTE_CHANGED_EVENT } from './web-record-host';
import { subscribeSignIn } from './sign-in-state';

interface Source extends InboxSource {
  account(): string | null;
  token(): Promise<string>;
  write: InboxPorts['write'];
  record(): RoadmapFile;
}

export function webPorts(source: Source, units: () => UnitSystem): InboxPorts {
  const live = () => {
    const account = source.connected() && source.account();
    return account ? { account, record: source.record() } : null;
  };
  return {
    ...inboxDevice, live, platform: 'web', now: () => new Date().toISOString(),
    usage: trackProductEvent, write: source.write, agreed: () => false,
    ...dropboxInbox(live, () => source.token()),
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
  private start?: Promise<void>;

  constructor(source: Source, units: () => UnitSystem) {
    super(webPorts(source, units), source);
    this.view = inboxView({ phase: 'loading' }, source.record().profile.inbox);
    this.io.openReview = (event, originals) =>
      reviewWindow.open?.(event, originals, answer => void this.run(answer)) ?? false;
  }

  mount = (place: 'settings' | 'picker' | 'plan') => {
    const changed = () => { if (this.visible()) this.refreshed(); else this.forget(); };
    const leave = subscribeSignIn(changed);
    window.addEventListener('storage', changed);
    window.addEventListener(REMOTE_CHANGED_EVENT, changed);
    onInboxEnd(this.end);
    if (this.visible() && place === 'plan') this.start ??= this.auto();
    return () => { leave(); window.removeEventListener(REMOTE_CHANGED_EVENT, changed); window.removeEventListener('storage', changed); };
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
      write: (value, erase) => source.store.setInbox(value, erase),
      refresh: () => source.store.refreshSaved(), record: () => source.store.file,
    }, () => page!.units);
    page = { controller, units, source };
  }
  page.units = units;
  return page.controller;
}
