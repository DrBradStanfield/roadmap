import { transition, type InboxEvent, type InboxState } from './cloud-inbox';
import { createEmptyFile } from './roadmap-file';

const now = '2026-12-23T00:00:00Z';
const record = createEmptyFile({ deviceId: 'test', now });
const live = { account: 'one', record };
const hash = (i: number) => i.toString(16).padStart(64, '0');
const file = (i: number) => ({ id: String(i), rev: 'a', size: 2, contentHash: hash(i), name: i + '.pdf' });
const first = file(1);
const bytes = (i: number) => ({ id: String(i), rev: 'a', sha256: 'sha256-' + hash(i + 100) });
const known: typeof record = { ...record, documents: [{
  id: 'doc', title: 'Letter', type: 'clinic_letter', date: '2026-12-23', fileRef: 'a.pdf',
  contentHash: bytes(1).sha256, mimeType: 'application/pdf', extractedText: '', addedAt: now,
  metadata: {}, sourceFileName: first.name,
}] };
const page = (files = [first], more = false) => ({ type: 'page', files, more } as const);
type Phase = InboxState['phase'];
type Kind = InboxEvent['type'];
const off: InboxState = { phase: 'off' };
const stored = { kind: 'listed', revision: 'initial', account: live.account, erase: '[0,null]', entries: [] };
const result = { extraction: { classification: 'lab_report', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null },
  at: now, bytes: 1, pages: { count: 1, truncated: false } };
const actions = {
  storeFailed: {}, refused: {}, closed: {}, enable: {}, restore: { stored }, open: {}, page: page(), press: {}, downloaded: bytes(1),
  uploading: {}, failed: {}, unreadable: {}, acknowledge: {}, claimed: {}, results: { result },
  show: {}, declined: {}, saved: { outcome: { values: 1, documents: 0, archived: 0 } },
  prepared: { originals: { [bytes(1).sha256]: false }, changed: [] }, off: {}, logout: {}, erase: {},
} satisfies Record<Kind, object>;
function step(from: InboxState, type: Kind, current = live): InboxState {
  return transition(from, { ...current, from, ...actions[type], type } as InboxEvent);
}
const list = (from: InboxState, files = [first], more = false) =>
  transition(from, { ...live, from, ...page(files, more) });
function book(state: InboxState) {
  if (!('book' in state) || state.phase === 'initial' || state.phase === 'paused') throw Error(state.phase);
  return state.book;
}
const loading: InboxState = { phase: 'loading' };
const restore = (stored: unknown) => transition(loading, { ...live, from: loading, type: 'restore', stored });
const initial = step(off, 'enable');
const idle = list(initial);
const listing = step(idle, 'open');
const checking = step(idle, 'press');
const claiming = step(checking, 'downloaded');
const sending = step(claiming, 'claimed');
const waiting = step(sending, 'results');
const preparing = step(waiting, 'show');
const reviewing = step(preparing, 'prepared');
const notice = step(checking, 'unreadable');
const stopped = step(waiting, 'off');
const states = { off, initial, idle, listing, checking, claiming, sending, waiting,
  reviewing, preparing, notice, stopped, loading, paused: step(initial, 'failed'),
  loadFailed: { phase: 'loadFailed' }, clearFailed: { phase: 'clearFailed' }, storageError: step(idle, 'storeFailed') } satisfies Record<Phase, InboxState>;

export { now, record, live, hash, file, first, bytes, known, type Phase, type Kind, off, stored, result, actions, step, list, book, restore, initial, idle, listing, checking, claiming, sending, waiting, reviewing, preparing, loading, notice, stopped, states };
