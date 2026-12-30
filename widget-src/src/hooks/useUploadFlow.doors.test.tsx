// @vitest-environment jsdom
/** US-12 AC26, US-82 AC10-12: what every call on the upload hook does in every state it can be in. Synthetic files only. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { result as read } from '@roadmap/health-core/cloud-inbox.test-helpers';
import { NO_CHOICES } from '@roadmap/health-core/upload-choices';
import type { SaveOutcome, UploadEffect, UploadEvent } from '@roadmap/health-core/upload-flow';
import { reviewWindow } from '../lib/inbox-review';
import type { UploadPort } from '../lib/upload-effects';
import { useUploadFlow } from './useUploadFlow';

const log: string[] = [];
const shared = vi.hoisted(() => ({ sharedSave: vi.fn() }));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));
vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => 'erase', recordFileSync: () => null }));
vi.mock('../lib/upload-bundle', () => ({ uploadBundle: () => ({}) }));
vi.mock('../lib/upload-shared-save', () => shared);
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: (name: string, counts: object = {}) => { log.push('cancelled' in counts ? `${name}:cancelled` : name); } }));
// The test answers for the files, so each state is reached by the flow's own events.
vi.mock('../lib/upload-effects', () => ({ runEffect: (port: UploadPort, e: UploadEffect) => { log.push(e.type); if (e.type === 'save') port.save(e.run, e.attempt); } }));

const outcome: SaveOutcome = { values: 1, documents: 0, archived: 0 };
const now = '2026-01-01T00:00:00.000Z';
const extraction = read.extraction;
let answer: (e: UploadEvent) => void;
beforeEach(() => { shared.sharedSave.mockImplementation(() => new Promise(resolve => { answer = resolve; })); });
afterEach(() => { cleanup(); for (const k of Object.keys(reviewWindow)) delete reviewWindow[k as keyof typeof reviewWindow]; });

function mount() {
  const hook = renderHook(() => useUploadFlow({ unitSystem: 'si', onComplete: () => {}, onClose: () => { log.push('shut'); } }));
  const flow = () => hook.result.current;
  const live = () => flow().live.current;
  const send = (...events: UploadEvent[]) => act(() => { for (const e of events) flow().send(e); });
  const pick = (size = 1) => act(() => flow().pick([Object.defineProperty(new File(['x'], 'a.pdf'), 'size', { value: size })] as unknown as FileList));
  const save = () => act(() => flow().save([], {}));
  const lands = (saved: boolean) => act(async () => {
    const s = live();
    const at = { run: s.run, attempt: 'attempt' in s ? s.attempt : 1 };
    answer(saved ? { type: 'saved', ...at, outcome } : { type: 'saveFailed', ...at, message: 'no' });
  });
  const inbox = () => act(() => {
    const taken = reviewWindow.open?.({ type: 'alreadyRead', account: 'one', erase: 'erase', now,
      files: [{ id: 'i', name: 'i.pdf', bytes: 1, hash: 'i', pages: null, status: { s: 'read', extraction, choices: NO_CHOICES } }] }, {},
      a => { log.push(`end:${typeof a === 'string' ? a : a.type}`); });
    log.push(taken ? 'taken' : 'refused');
  });
  act(() => { flow().skipConnect(); flow().connectInbox(false, () => { log.push('show'); }); });
  return { hook, flow, live, send, pick, save, lands, inbox };
}
type Page = ReturnType<typeof mount>;

const converted = (p: Page) => { p.pick(); p.send({ type: 'hashed', run: 1, id: 'f0', hash: 'h', known: null }, { type: 'converted', run: 1, id: 'f0', pages: 1, truncated: false }); };
const review = (p: Page) => { converted(p); p.send({ type: 'answered', run: 1, id: 'f0', extraction, legacy: false, now }); };
const STATES: Record<string, (p: Page) => unknown> = {
  choosing: () => {},
  allRefused: p => p.pick(1e12),
  reading: p => p.pick(),
  readingAgain: p => { converted(p); p.send({ type: 'sendFailed', run: 1, id: 'f0', failure: 'server_error' }, { type: 'retry', id: 'all' }); },
  reviewing: review,
  unread: p => { p.pick(); p.send({ type: 'hashed', run: 1, id: 'f0', hash: 'h', known: null }, { type: 'convertFailed', run: 1, id: 'f0', reason: 'unreadable' }); },
  runRefused: p => { p.pick(); p.send({ type: 'runRefused', run: 1, reason: 'server' }); },
  saving: p => { review(p); p.save(); },
  saveFailed: async p => { review(p); p.save(); await p.lands(false); },
  done: async p => { review(p); p.save(); await p.lands(true); },
  inboxReview: p => p.inbox(),
  inboxSaving: p => { p.inbox(); p.save(); },
  inboxFailed: async p => { p.inbox(); p.save(); await p.lands(false); },
  inboxDone: async p => { p.inbox(); p.save(); await p.lands(true); },
};
const NAMES = Object.keys(STATES);

/** The phase after the call, then what it did, in order. `skip`: the connect-first page shows again. */
async function after(name: string, call: (p: Page) => unknown) {
  const page = mount();
  await STATES[name](page);
  log.length = 0;
  await call(page);
  if (!page.flow().skipArchive) log.push('skip');
  return { page, did: [page.live().phase, ...log].join(' ') };
}

const CALLS: Record<string, [(p: Page) => unknown, string[]]> = {
  'a file is picked': [p => p.pick(), [
    'open hash', 'open forget hash', 'open', 'open', 'open', 'open forget hash', 'open hash', 'saving', 'saveFailed', 'done', 'open', 'saving', 'saveFailed', 'done']],
  'the read is cancelled': [p => act(() => p.flow().cancel()), [
    'choosing', 'choosing forget', 'choosing upload_outcome:cancelled forget', 'choosing abort forget', 'choosing forget', 'choosing forget', 'choosing', 'saving', 'choosing forget', 'choosing',
    'choosing forget', 'choosing forget', 'choosing forget', 'choosing']],
  'Save is pressed': [p => p.save(), [
    'choosing', 'saving save', 'open', 'open', 'saving save', 'saving save', 'failed', 'saving', 'saving save', 'done', 'saving save', 'saving', 'saving save', 'done']],
  'the review is counted': [p => act(() => p.flow().endReview({})), [
    'choosing', 'open', 'open', 'open', 'open upload_review', 'open', 'failed upload_review', 'saving upload_review', 'saveFailed upload_review', 'done', 'open', 'saving', 'saveFailed', 'done']],
  'the window is closed': [p => act(() => p.flow().close()), [
    'choosing shut skip', 'choosing forget shut skip', 'open shut', 'open shut', 'open shut', 'choosing forget shut skip', 'choosing shut skip', 'saving shut', 'saveFailed shut', 'choosing shut skip',
    'choosing end:closed forget shut skip', 'saving', 'choosing end:closed forget shut skip', 'choosing end:saved shut skip']],
  'the review is discarded': [p => act(() => p.flow().discard()), [
    'choosing shut skip', 'choosing forget shut skip', 'choosing forget shut skip', 'choosing abort forget shut skip', 'choosing forget shut skip', 'choosing forget shut skip', 'choosing shut skip', 'saving', 'choosing forget shut skip', 'choosing shut skip',
    'choosing end:declined forget shut skip', 'saving', 'choosing end:declined forget shut skip', 'choosing end:declined shut skip']],
  'the Inbox opens a review': [p => p.inbox(), [
    'open show taken', ...['open', 'open', 'open', 'open', 'open', 'failed', 'saving', 'saveFailed', 'done', 'open', 'saving', 'saveFailed', 'done'].map(s => `${s} show refused`)]],
  // Turned off, erased or logged off. It is told nothing: it ended the review itself.
  'the Inbox ends its review': [() => act(() => reviewWindow.discard?.()), [
    'choosing', 'open', 'open', 'open', 'open', 'open', 'failed', 'saving', 'saveFailed', 'done', 'choosing forget shut', 'choosing forget shut', 'choosing forget shut', 'choosing shut']],
  'the page goes away': [p => p.hook.unmount(), [
    'choosing', 'choosing forget', 'choosing forget', 'choosing abort forget', 'choosing forget', 'choosing forget', 'choosing', 'saving', 'choosing forget', 'choosing', 'choosing forget', 'choosing forget', 'choosing forget', 'choosing']],
};

describe.each(Object.entries(CALLS))('US-12 AC26: %s', (_call, [call, row]) => {
  it.each(NAMES.map((name, i) => [name, row[i]] as const))('in %s: %s', async (name, want) => {
    expect((await after(name, call)).did).toBe(want);
  });
});

describe('US-12 AC26: a Save that answers', () => {
  it.each([
    ['saving', true, 'done upload_review forget upload_saved'], ['saving', false, 'saveFailed'],
    ['inboxSaving', true, 'done forget'], ['inboxSaving', false, 'saveFailed'],
  ] as const)('in %s, saved %s: %s', async (name, saved, want) => {
    expect((await after(name, p => p.lands(saved))).did).toBe(want);
  });
  it('after the page went away: the hand upload still ends its review, once', async () => {
    expect((await after('saving', async p => { p.hook.unmount(); await p.lands(true); })).did).toBe('done upload_review forget');
  });
  it('after the Inbox ended its review: nothing', async () => {
    expect((await after('inboxSaving', async p => { act(() => reviewWindow.discard?.()); await p.lands(true); })).did).toBe('choosing forget shut');
  });
});

describe('US-82 AC10-12: the Inbox is told how its own review ended, once', () => {
  const ways = { closed: CALLS['the window is closed'][0], declined: CALLS['the review is discarded'][0], ended: CALLS['the Inbox ends its review'][0] };
  it.each(Object.entries(ways))('%s: a second press and a later hand upload tell it nothing', async (_way, end) => {
    const { page } = await after('inboxReview', end);
    log.length = 0;
    await end(page);
    for (const leave of [ways.closed, ways.declined]) { page.pick(); await leave(page); }
    act(() => page.flow().discard());
    expect(log.filter(l => l.startsWith('end:'))).toEqual([]);
  });
  it('the next review answers for itself', async () => {
    const { page } = await after('inboxReview', ways.closed);
    log.length = 0;
    page.inbox();
    await ways.declined(page);
    expect(log).toEqual(['show', 'taken', 'end:declined', 'forget', 'shut']);
  });
  it('is refused while the window is already open', () => {
    const page = mount();
    act(() => { page.flow().connectInbox(true, () => { log.push('show'); }); });
    log.length = 0;
    page.inbox();
    expect([page.live().phase, ...log]).toEqual(['choosing', 'refused']);
  });
});
