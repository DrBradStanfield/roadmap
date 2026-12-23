import { NO_CHOICES } from './upload-choices';
import { transition, type InboxEvent, type InboxState } from './cloud-inbox';
import { createEmptyFile } from './roadmap-file';

const now = '2026-12-23T00:00:00Z';
const record = createEmptyFile({ deviceId: 'test', now });
const live = { account: 'one', record };
const hash = (i: number) => i.toString(16).padStart(64, '0');
const file = (i: number) => ({ id: String(i), rev: 'a', contentHash: hash(i), name: i + '.pdf' });
const first = file(1);
const bytes = (i: number) => ({ id: String(i), rev: 'a', sha256: hash(i + 100) });
const known: typeof record = { ...record, documents: [{
  id: 'doc', title: 'Letter', type: 'clinic_letter', date: '2026-12-23', fileRef: 'a.pdf',
  contentHash: bytes(1).sha256, mimeType: 'application/pdf', extractedText: '', addedAt: now,
  metadata: {}, sourceFileName: first.name,
}] };
const page = (files = [first], more = false) => ({ type: 'page', files, more } as const);
type Phase = InboxState['phase'];
type Kind = InboxEvent['type'];
const off: InboxState = { phase: 'off' };
const stored = { kind: 'listed', account: live.account, erase: '[0,null]', entries: [] };
const result = { extraction: { classification: 'lab_report', reportDate: null, values: [], additionalValues: [], unrecognized: [], document: null },
  at: now, bytes: 1, pages: { count: 1, truncated: false }, choices: NO_CHOICES };
const actions = {
  storeFailed: { landed: false }, refused: {}, close: {}, enable: {}, restore: { stored }, open: {}, page: page(), press: {}, downloaded: bytes(1),
  uploading: {}, failed: {}, unreadable: {}, acknowledge: {}, claimed: {}, results: { result }, chose: { id: bytes(1).sha256, change: { testDay: null }, now },
  show: {}, decline: {}, save: {}, missing: {}, verified: bytes(1), landed: {}, off: {}, logout: {}, erase: {},
} satisfies Record<Kind, object>;
function step(from: InboxState, type: Kind, current = live): InboxState {
  return transition(from, { ...current, from, ...actions[type], type } as InboxEvent);
}
const list = (from: InboxState, files = [first], more = false) =>
  transition(from, { ...live, from, ...page(files, more) });
function book(state: InboxState) {
  if (!('book' in state) || state.phase === 'initial') throw Error(state.phase);
  return state.book;
}
const restore = (stored: unknown) => transition(off, { ...live, from: off, type: 'restore', stored });
const initial = step(off, 'enable');
const idle = list(initial);
const listing = step(idle, 'open');
const checking = step(idle, 'press');
const claiming = step(checking, 'downloaded');
const sending = step(claiming, 'claimed');
const waiting = step(sending, 'results');
const reviewing = step(waiting, 'show');
const saving = step(reviewing, 'save');
const keeping = step(saving, 'verified');
const notice = step(checking, 'unreadable');
const stopped = step(waiting, 'off');
const states = { off, initial, idle, listing, checking, claiming, sending, waiting,
  reviewing, saving, keeping, notice, stopped, storageError: step(idle, 'storeFailed') } satisfies Record<Phase, InboxState>;

export { now, record, live, hash, file, first, bytes, known, type Phase, type Kind, off, stored, result, actions, step, list, book, restore, initial, idle, listing, checking, claiming, sending, waiting, reviewing, saving, keeping, notice, stopped, states };
