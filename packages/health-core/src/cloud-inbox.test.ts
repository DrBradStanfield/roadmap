import { describe, expect, it } from 'vitest';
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
const actions = {
  refused: {}, close: {}, enable: {}, restore: { stored }, open: {}, page: page(), press: {}, downloaded: bytes(1),
  uploading: {}, failed: {}, unreadable: {}, acknowledge: {}, claimed: {}, results: {},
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
  reviewing, saving, keeping, notice, stopped } satisfies Record<Phase, InboxState>;

describe('US-82 AC1 to AC8', () => {
  const moves: Record<Phase, Partial<Record<Kind, Phase>>> = {
    off: { enable: 'initial', restore: 'idle' },
    initial: { page: 'idle', failed: 'initial' },
    idle: { open: 'listing', press: 'checking' },
    listing: { page: 'idle', failed: 'idle' },
    checking: { refused: 'idle', downloaded: 'claiming', uploading: 'idle', failed: 'idle', unreadable: 'notice' },
    claiming: { refused: 'idle', claimed: 'sending', failed: 'idle' },
    sending: { refused: 'idle', results: 'waiting', failed: 'idle', unreadable: 'notice' },
    notice: { acknowledge: 'idle' },
    waiting: { open: 'listing', show: 'reviewing' },
    reviewing: { close: 'waiting', decline: 'idle', save: 'saving' },
    saving: { verified: 'keeping', missing: 'keeping', failed: 'waiting' },
    keeping: { landed: 'idle', failed: 'waiting' },
    stopped: {},
  };
  for (const phase of Object.keys(states) as Phase[]) {
    it(phase + ' against every event', () => {
      const state = states[phase];
      expect(state.phase).toBe(phase);
      for (const kind of Object.keys(actions) as Kind[]) {
        const next = step(state, kind);
        const expected = ['off', 'logout', 'erase'].includes(kind) ? 'stopped' : moves[phase][kind];
        if (expected) expect(next.phase, kind).toBe(expected);
        else expect(next, kind).toEqual(state);
      }
    });
  }
});

it('US-82 AC1 checks live consent at every step and discards all work', () => {
  expect(step(off, 'enable', { ...live, account: '' })).toEqual(stopped);
  for (const current of [
    { ...live, account: 'two' },
    ...[{ eraseEpoch: 1 }, { erasedAt: now }].map(meta => ({
      ...live, record: { ...record, meta: { ...record.meta, ...meta } },
    })),
  ]) {
    for (const state of Object.values(states).slice(1)) {
      for (const kind of Object.keys(actions) as Kind[]) {
        expect(step(state, kind, current)).toEqual({ phase: 'stopped' });
      }
    }
    expect(transition(off, { ...current, from: off, type: 'restore', stored: book(waiting) })).toEqual(stopped);
  }
  for (const type of ['erase', 'logout', 'off'] as const) {
    const end = transition(waiting, { type });
    expect(end).toEqual({ phase: 'stopped' });
    expect(transition(end, { ...live, from: sending, type: 'results' })).toEqual(end);
  }
});

it('US-82 AC2 holds every initial page until a press and waits for the final ordinary page', () => {
  const partial = list(initial, [first], true);
  expect(partial.phase).toBe('initial');
  const held = list(partial, [file(2)]);
  expect(book(held).entries.map(e => e.file)).toEqual([first, file(2)]);
  const more = list(step(restore(book(held)), 'open'), [first, file(2), file(3)], true);
  expect(more.phase).toBe('listing');
  expect(list(more, [])).toMatchObject({ phase: 'checking', file: file(3), queue: [] });
  expect(step(held, 'press')).toMatchObject({ phase: 'checking', file: first, queue: [file(2)] });
});

it('US-82 AC2 excludes ZIPs and nested paths', () => {
  expect(list(listing, [{ ...file(2), name: 'a.ZiP' }, { ...file(3), name: 'a/b.pdf' }, file(4)]))
    .toMatchObject({ phase: 'checking', file: file(4), queue: [] });
});

it('US-82 AC3 skips the same revision and declined copies but checks changed bytes', () => {
  const done = step(reviewing, 'decline');
  const next = step(restore(book(done)), 'open');
  expect(list(next, [first, { ...first, id: 'copy' }, { ...first, rev: 'b' }])).toEqual(done);
  const changed = { ...first, rev: 'b', contentHash: hash(2) };
  expect(list(next, [changed, changed])).toMatchObject({ phase: 'checking', file: changed, queue: [] });
});

it('US-82 AC4 excludes known files before counting ten sends', () => {
  let state = list(step(list(initial, []), 'open'), Array.from({ length: 12 }, (_, i) => file(i + 1)));
  state = step(state, 'downloaded', { ...live, record: known });
  expect(book(state).entries).toEqual([{ status: 'done', file: first }]);
  expect(step(claiming, 'claimed', { ...live, record: known }).phase).toBe('idle');
  for (let i = 2; i <= 11; i++) {
    state = transition(state, { ...live, from: state, type: 'downloaded', ...bytes(i) });
    state = step(state, 'claimed');
    expect(state).toMatchObject({ phase: 'sending', sent: i - 1 });
    state = step(state, 'results');
  }
  expect(state.phase).toBe('waiting');
  expect(book(state).entries.filter(e => e.status === 'waiting')).toHaveLength(10);
  expect(step(step(state, 'show'), 'decline')).toMatchObject({ phase: 'waiting', review: { file: file(3) } });
});

it('US-82 AC5 requires the claim, ignores late replies and restores reviews by hash', () => {
  expect(step(checking, 'claimed')).toBe(checking);
  expect(book(claiming).entries).toMatchObject([{ status: 'claimed', sha256: bytes(1).sha256 }]);
  expect(restore(book(waiting))).toEqual(waiting);
  expect(list(step(restore(book(waiting)), 'open'))).toEqual(waiting);
  const retry = step(step(sending, 'failed'), 'open');
  const fresh = step(step(list(retry), 'downloaded'), 'claimed');
  expect(fresh.phase).toBe('sending');
  expect(transition(fresh, { ...live, from: sending, type: 'results' })).toBe(fresh);
});

it('US-82 AC6 leaves uploads for next open without charging a failure', () => {
  const deferred = step(checking, 'uploading');
  expect(list(step(deferred, 'open'))).toMatchObject({ phase: 'checking', failures: 0, file: first });
});

it('US-82 AC6 stops after three attempts and names unreadable content once', () => {
  let state = sending;
  for (let failures = 1; failures <= 2; failures++) {
    state = step(state, 'failed');
    expect(state.phase).toBe('idle');
    state = list(step(restore(book(state)), 'open'));
    expect(state).toMatchObject({ phase: 'checking', failures });
    state = step(step(state, 'downloaded'), 'claimed');
  }
  expect(step(state, 'failed')).toMatchObject({ phase: 'notice', name: first.name });
  expect(notice).toMatchObject({ phase: 'notice', reason: 'unreadable', name: first.name });
  const done = step(notice, 'acknowledge');
  expect(list(step(restore(book(done)), 'open'), [{ ...first, id: 'copy' }])).toEqual(done);
});

it('US-82 AC7 pins the revision and verifies the bytes before keeping', () => {
  for (const change of [{ rev: 'b' }, { id: 'other' }]) {
    expect(transition(checking, { ...live, from: checking, type: 'downloaded', ...bytes(1), ...change }).phase).toBe('idle');
  }
  expect(keeping).toMatchObject({ phase: 'keeping', review: { sha256: bytes(1).sha256 } });
});

it('US-82 AC7 keeps the review until the save lands', () => {
  expect(restore(book(keeping))).toEqual(waiting);
  expect(step(keeping, 'failed')).toEqual(waiting);
  expect(book(step(keeping, 'landed')).entries).toEqual([{ status: 'done', file: first }]);
});

it('US-82 AC8 rejects the entire damaged list', () => {
  const [entry] = book(waiting).entries;
  for (const bad of [null, {}, 'broken', { ...stored, entries: [entry, {}] },
    { ...stored, entries: [entry, entry] }, { ...stored, entries: [{ ...entry, sha256: '' }] }]) {
    expect(restore(bad)).toEqual({ phase: 'stopped' });
  }
});

it('US-82 AC2 discards partial listings and starts again with the full folder', () => {
  const restart = step(list(initial, [first], true), 'failed');
  expect(restart).toEqual(initial);
  expect(list(restart, [file(2)])).toEqual(list(initial, [file(2)]));
  for (const prior of [idle, waiting]) {
    const back = step(list(step(prior, 'open'), [file(2)], true), 'failed');
    expect(back).toEqual(prior);
    expect(list(step(back, 'open'), [file(3)])).toMatchObject({ phase: 'checking', file: file(3), queue: [] });
  }
});

it('US-82 AC5 ends the check with the previous book if storing the claim fails', () => {
  const retry = list(step(step(sending, 'failed'), 'open'), [first, file(2)]);
  for (const start of [retry, list(step(list(initial, []), 'open'), [first, file(2)])]) {
    const pending = step(start, 'downloaded');
    expect(pending.phase).toBe('claiming');
    const back = step(pending, 'failed');
    expect(back).toEqual({ phase: 'idle', book: book(start) });
    expect(transition(back, { ...live, from: pending, type: 'claimed' })).toBe(back);
  }
});

it('US-82 AC6 charges each interrupted send once and requires a fresh claim', () => {
  let state = sending;
  for (const failures of [1, 2]) {
    const back = restore(book(state));
    expect(book(back).entries).toEqual([{ status: 'retry', file: first, failures }]);
    expect(restore(book(back))).toEqual(back);
    const next = list(step(back, 'open'));
    expect(step(next, 'claimed')).toBe(next);
    const pending = step(next, 'downloaded');
    expect(pending).toMatchObject({ phase: 'claiming', claim: { failures, sha256: bytes(1).sha256 } });
    state = step(pending, 'claimed');
    expect(state.phase).toBe('sending');
  }
  const end = restore(book(state));
  expect(end).toMatchObject({ phase: 'notice', name: first.name });
  expect(book(end).entries).toEqual([{ status: 'unreadablePending', file: first }]);
  const done = step(end, 'acknowledge');
  expect(list(step(restore(book(done)), 'open'))).toEqual(done);
});

it('US-82 AC7 keeps reviewed values without a missing original until the save lands', () => {
  const values = step(saving, 'missing');
  expect(values).toEqual({ ...keeping, original: false });
  expect(step(values, 'failed')).toEqual(waiting);
  expect(step(values, 'landed')).toEqual(step(keeping, 'landed'));
});

it('US-82 AC7 names a changed file once, drops the old review and checks the replacement', () => {
  for (const change of [{ sha256: hash(2) }, { rev: 'b', sha256: hash(2) }]) {
    const changed = transition(saving, { ...live, from: saving, type: 'verified', ...bytes(1), ...change });
    expect(changed).toMatchObject({ phase: 'notice', reason: 'changed', name: first.name });
    expect(book(changed).entries).toEqual([{ status: 'changedPending', file: first }]);
    expect(restore(book(changed))).toEqual(changed);
    const done = step(changed, 'acknowledge');
    expect(done.phase).toBe('idle');
    expect(restore(book(done))).toEqual(done);
    const replacement = { ...first, rev: 'b', contentHash: hash(2) };
    expect(list(step(done, 'open'), [first, replacement])).toMatchObject({
      phase: 'checking', file: replacement, failures: 0, queue: [],
    });
  }
});

it('US-82 AC2 restores unlisted consent separately from a completed empty folder', () => {
  const partial = list(initial, [first], true);
  if (partial.phase !== 'initial') throw Error(partial.phase);
  expect(partial.book).toEqual({ kind: 'unlisted', account: live.account, erase: stored.erase });
  expect(restore(partial.book)).toEqual(initial);
  expect(restore({ ...partial.book, entries: [] })).toEqual(stopped);
  expect(restore({ ...partial.book, account: 'two' })).toEqual(stopped);
  expect(restore({ ...partial.book, erase: '[1,null]' })).toEqual(stopped);
  expect(restore(stored)).toEqual(list(initial, []));
});

it('US-82 AC2 one press covers the full backlog across opens and changed content qualifies immediately', () => {
  const files = Array.from({ length: 11 }, (_, i) => file(i + 1));
  const held = list(initial, files);
  expect(book(held).entries.filter(e => e.status === 'backlog')).toHaveLength(11);
  const changed = { ...first, rev: 'b', contentHash: hash(99) };
  expect(list(step(held, 'open'), [changed])).toMatchObject({ phase: 'checking', file: changed });
  let state = step(held, 'press');
  for (let i = 1; i <= 10; i++) {
    const pending = transition(state, { ...live, from: state, type: 'downloaded', ...bytes(i) });
    state = step(step(pending, 'claimed'), 'results');
  }
  expect(state.phase).toBe('waiting');
  expect(list(step(restore(book(state)), 'open'), files)).toMatchObject({ phase: 'checking', file: file(11) });
});

it('US-82 AC3 compares versions and copies independently within a listing and across opens', () => {
  const sameVersion = { ...first, contentHash: hash(9) };
  const copy = { ...first, id: 'copy', rev: 'b' };
  expect(list(listing, [sameVersion])).toEqual(idle);
  expect(book(list(initial, [first, sameVersion, copy])).entries).toEqual([{ status: 'backlog', file: first }]);
});

it('US-82 AC4 checks SHA-256 format and compares bytes across distinct Dropbox entries', () => {
  for (const sha256 of ['a'.repeat(63), 'a'.repeat(65), 'g'.repeat(64), 'A'.repeat(64)]) {
    expect(transition(checking, { ...live, from: checking, type: 'downloaded', ...bytes(1), sha256 }).phase).toBe('idle');
  }
  const from = list(step(waiting, 'open'), [file(2)]);
  expect(transition(from, { ...live, from, type: 'downloaded', ...bytes(2), sha256: bytes(1).sha256 })).toEqual(waiting);
});

it.each(['restore', 'open', 'show', 'save'] as const)('US-82 AC5 checks every review on %s', type => {
  const other = { status: 'waiting', file: file(2), sha256: bytes(2).sha256 };
  const match = book(waiting).entries[0];
  for (const entries of [[match, other], [other, match], [match]]) {
    const stored = { ...book(waiting), entries };
    const start = restore(stored);
    const from = type === 'restore' ? off : type === 'save' ? step(start, 'show') : start;
    const next = transition(from, { ...live, record: known, from, type, stored });
    expect(book(next).entries).toContainEqual({ status: 'done', file: first });
    if (type === 'open') expect(next.phase).toBe('listing');
    else if (entries.length === 1) expect(next.phase).toBe('idle');
    else {
      const phase = entries[0] === match || type === 'restore' ? 'waiting' : type === 'show' ? 'reviewing' : 'saving';
      expect(next).toMatchObject({ phase, review: other });
    }
  }
});

it('US-82 AC5 closing keeps the same review for later', () => {
  expect(step(reviewing, 'close')).toEqual(waiting);
});

it.each(['checking', 'claiming', 'sending'] as const)('US-82 AC6 ends %s without charging a read', phase => {
  const retry = list(step(step(sending, 'failed'), 'open'), [first, file(2)]);
  const pending = step(retry, 'downloaded');
  const from = phase === 'sending' ? step(pending, 'claimed') : phase === 'claiming' ? pending : retry;
  const end = step(from, 'refused');
  expect(end).toEqual({ phase: 'idle', book: book(retry) });
  expect(list(step(restore(book(end)), 'open'))).toMatchObject({ phase: 'checking', failures: 1 });
});

it('US-82 AC6 a file that will not download lets the next one be checked, and is tried again next open', () => {
  const second = file(2);
  const next = step(list(step(restore(stored), 'open'), [first, second]), 'failed');
  expect(next).toMatchObject({ phase: 'checking', file: second });
  const again = list(step(step(next, 'failed'), 'open'), [first, second]);
  expect(again).toMatchObject({ phase: 'checking', file: first, failures: 0 });
});

it('US-82 AC6 restores an unreadable notice until acknowledged', () => {
  const resumed = restore(book(notice));
  expect(resumed).toMatchObject({ phase: 'notice', name: first.name });
  const done = step(resumed, 'acknowledge');
  expect(book(done).entries).toEqual([{ status: 'done', file: first }]);
  expect(restore(book(done))).toEqual(done);
});

it('US-82 AC7 accepts identical bytes at another revision only for the pinned id', () => {
  const verified = { ...live, from: saving, type: 'verified', ...bytes(1), rev: 'b' } as const;
  expect(transition(saving, verified)).toEqual(keeping);
  expect(transition(saving, { ...verified, id: 'other' })).toBe(saving);
});

it('US-82 AC5 identifies the selected review by its hash after a round trip', () => {
  const restored: InboxState = JSON.parse(JSON.stringify(reviewing));
  expect(step(restored, 'save')).toEqual(saving);
});
