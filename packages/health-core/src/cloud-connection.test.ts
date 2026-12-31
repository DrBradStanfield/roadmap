/** Each row of CloudConnectionTests.swift, in its order (US-25 AC11m). Change a row there and here together. */
import { describe, expect, it } from 'vitest';
import {
  statusOf, transition,
  type CloudConnection, type CloudEffect, type CloudEvent, type CloudNews, type CloudOutcome, type CloudProblem, type CloudProvider,
  type CloudSave, type CloudStatus, type Held,
} from './cloud-connection';

const t0 = 1_000_000;
const t1 = 2_000_000;
const p: CloudProblem = { kind: 'unreachable' };
const full: CloudProblem = { kind: 'storage-full' };
const view = { record: '{}', erase: 'e', session: 9 };
const another = 'Disconnect from Dropbox first, then connect Google Drive.';
const otherAccount = 'That is a different Dropbox account from the one this iPhone syncs with. To use it, disconnect first, then connect it.';

const clean = (at: number): CloudSave => ({ kind: 'clean', at });
const saving: CloudSave = { kind: 'saving' };
const failed = (problem: CloudProblem) => ({ kind: 'failed', problem }) as const;
const done: CloudOutcome = { kind: 'done' };

const phoneAt = (attempt: number, copiedFrom: CloudProvider | null = null): CloudConnection => ({ kind: 'phone', attempt, copiedFrom });
const closedWith = (problem: CloudProblem | null, attempt = 4, connectedAt = 2, firstConnect = false): CloudConnection =>
  ({ kind: 'closed', provider: 'dropbox', attempt, connectedAt, firstConnect, problem });
const trying = ({ attempt = 4, connectedAt = 2, first = false, tries = 1, edits = 0, held = {} }: {
  attempt?: number; connectedAt?: number; first?: boolean; tries?: number; edits?: number; held?: Partial<Held>;
} = {}): CloudConnection => ({
  kind: 'opening', provider: 'dropbox', attempt, connectedAt, firstConnect: first, tries, editsSince: edits, held: { news: {}, failures: {}, ...held },
});
const openWith = (save: CloudSave, session = 7): CloudConnection => ({ kind: 'open', provider: 'dropbox', attempt: 4, connectedAt: 2, session, save });
const closingAt = (attempt: number, firstConnect = false): CloudConnection => ({ kind: 'closing', provider: 'dropbox', attempt, firstConnect });

const phone = phoneAt(4);
const closed = closedWith(null);
const closedFirst = closedWith(p, 4, 2, true);
const opening = trying();
const open = openWith(clean(t0));
const closing = closingAt(4);

const launched = (provider: CloudProvider | null, firstConnect = false): CloudEvent => ({ type: 'launched', provider, firstConnect });
const signInStarted = (provider: CloudProvider): CloudEvent => ({ type: 'signInStarted', provider });
const signInReturned = (key: number, provider: CloudProvider, other = false): CloudEvent => ({ type: 'signInReturned', key, provider, otherAccount: other });
const keepFailed = (attempt: number, onFile = true): CloudEvent => ({ type: 'keepFailed', attempt, problem: p, onFile });
const opened = (attempt: number): CloudEvent => ({ type: 'opened', attempt, session: 9, at: t1 });
const openFailed = (attempt: number): CloudEvent => ({ type: 'openFailed', attempt, problem: p });
const news = (session: number, said: CloudNews): CloudEvent => ({ type: 'news', session, news: said, at: t1 });
const syncEnded = (session: number, outcome: CloudOutcome): CloudEvent => ({ type: 'syncEnded', session, outcome, at: t1 });
const eraseEnded = (session: number, outcome: CloudOutcome): CloudEvent => ({ type: 'eraseEnded', session, outcome, at: t1 });
const disconnectEnded = (attempt: number, close: string | null = null): CloudEvent => ({ type: 'disconnectEnded', attempt, close });
const closeFailed = (attempt: number): CloudEvent => ({ type: 'closeFailed', attempt });
const openStarted: CloudEvent = { type: 'openStarted' };
const edited: CloudEvent = { type: 'edited' };
const syncStarted: CloudEvent = { type: 'syncStarted' };
const disconnectStarted: CloudEvent = { type: 'disconnectStarted' };

const refuse = (message: string): CloudEffect => ({ type: 'refuse', message });
const openAt = (attempt: number, firstConnect = false, mergePhone = false): CloudEffect => ({ type: 'open', attempt, firstConnect, mergePhone });
const closeSession = (attempt: number): CloudEffect => ({ type: 'closeSession', attempt });
const cancel: CloudEffect = { type: 'cancel' };
const keep: CloudEffect = { type: 'keep' };
const unkeep: CloudEffect = { type: 'unkeep' };
const showPhone: CloudEffect = { type: 'showPhone' };
const showCloud: CloudEffect = { type: 'showCloud', view };
const remember: CloudEffect = { type: 'remember', provider: 'dropbox' };

type Row = [state: CloudConnection, event: CloudEvent, next: CloudConnection, effects?: CloudEffect[]];
const drop = (state: CloudConnection, events: CloudEvent[]): Row[] => events.map((event) => [state, event, state]);
const held = { news: { 9: view }, failures: { 9: full } };

const ROWS: Row[] = [
  ...drop(phone, [launched(null), launched('dropbox'), signInStarted('google-drive'), keepFailed(4),
    openStarted, edited, opened(4), openFailed(4),
    news(7, { kind: 'saving' }), syncStarted, syncEnded(7, done),
    eraseEnded(7, done), disconnectStarted, disconnectEnded(4), closeFailed(4)]),
  [phoneAt(0), launched(null), phoneAt(0)],
  [phoneAt(0), launched('dropbox'), closedWith(null, 0, 0)],
  [phoneAt(0), launched('dropbox', true), closedWith(null, 0, 0, true)],
  [phoneAt(0), launched(null, true), phoneAt(0)],
  [phone, signInReturned(4, 'dropbox'), trying({ attempt: 5, connectedAt: 5, first: true }), [keep, openAt(5, true)]],
  [phone, signInReturned(4, 'dropbox', true), trying({ attempt: 5, connectedAt: 5, first: true }), [keep, openAt(5, true)]],
  [phone, signInReturned(3, 'dropbox'), phone, [cancel]],

  ...drop(closed, [launched('dropbox'), signInStarted('dropbox'), keepFailed(4), edited,
    opened(4), openFailed(4), news(7, { kind: 'synced' }),
    syncStarted, syncEnded(7, done), eraseEnded(7, done),
    disconnectEnded(4), closeFailed(4)]),
  [closed, signInStarted('google-drive'), closed, [refuse(another)]],
  [closed, signInReturned(2, 'dropbox'), trying({ attempt: 5 }), [keep, openAt(5)]],
  [closed, signInReturned(2, 'google-drive'), closed, [refuse(another)]],
  [closed, signInReturned(1, 'dropbox'), closed, [cancel]],
  [closed, signInReturned(1, 'google-drive'), closed, [refuse(another)]],
  [closed, signInReturned(0, 'google-drive'), closed, [cancel]],
  [closed, signInReturned(2, 'dropbox', true), closed, [refuse(otherAccount)]],
  [closedWith(p), openStarted, trying({ attempt: 5 }), [openAt(5)]],
  [closed, disconnectStarted, closingAt(5)],
  [closedFirst, openStarted, trying({ attempt: 5, first: true }), [openAt(5, true)]],
  [closedFirst, signInReturned(2, 'dropbox'), trying({ attempt: 5, first: true }), [keep, openAt(5, true)]],
  [closedFirst, disconnectStarted, closingAt(5, true)],

  ...drop(opening, [launched('dropbox'), signInStarted('dropbox'), keepFailed(3), openStarted,
    opened(3), openFailed(3), news(9, { kind: 'saving' }),
    syncStarted, syncEnded(7, done), eraseEnded(7, done),
    disconnectEnded(4), closeFailed(4)]),
  [opening, signInStarted('google-drive'), opening, [refuse(another)]],
  [opening, signInReturned(2, 'dropbox'), trying({ attempt: 5 }), [keep, openAt(5)]],
  [trying({ first: true }), signInReturned(2, 'dropbox'), trying({ attempt: 5, first: true }), [keep, openAt(5, true)]],
  [opening, signInReturned(2, 'google-drive'), opening, [refuse(another)]],
  [opening, keepFailed(4), closedWith(p), [closeSession(4), showPhone]],
  [opening, keepFailed(4, false), phoneAt(4), [unkeep]],
  [trying({ first: true }), keepFailed(4), closedFirst, [closeSession(4), showPhone]],
  [trying({ first: true }), keepFailed(4, false), phoneAt(4), [unkeep]],
  [trying({ first: true }), openStarted, trying({ first: true })],
  [opening, edited, trying({ edits: 1 })],
  [opening, opened(4), openWith(clean(t1), 9), [remember]],
  [trying({ first: true }), opened(4), openWith(clean(t1), 9), [remember]],
  [trying({ held }), opened(4), openWith(failed(full), 9), [showCloud, remember]],
  [trying({ edits: 1 }), opened(4), trying({ attempt: 5, tries: 2 }), [openAt(5, false, true)]],
  [trying({ first: true, edits: 1 }), opened(4), trying({ attempt: 5, tries: 2 }), [openAt(5, false, true)]],
  [trying({ tries: 3, edits: 1 }), opened(4), closedWith({ kind: 'busy' }), [closeSession(4)]],
  [opening, openFailed(4), closedWith(p)],
  [trying({ first: true }), openFailed(4), closedFirst],
  [opening, news(9, failed(full)), trying({ held: { failures: { 9: full } } })],
  [trying({ held }), news(9, { kind: 'synced' }), trying({ held: { news: { 9: view } } })],
  [opening, news(9, { kind: 'changed', view }), trying({ held: { news: { 9: view } } })],
  [opening, disconnectStarted, closingAt(5)],
  [trying({ first: true }), disconnectStarted, closingAt(5, true)],

  ...drop(open, [launched('dropbox'), signInStarted('dropbox'), keepFailed(3), openStarted,
    opened(4), openFailed(4), news(9, failed(p)),
    news(7, { kind: 'other' }), syncEnded(7, { kind: 'waiting' }), syncEnded(9, done),
    eraseEnded(9, done), disconnectEnded(4), closeFailed(4)]),
  [open, signInStarted('google-drive'), open, [refuse(another)]],
  [open, signInReturned(2, 'dropbox'), trying({ attempt: 5 }), [keep, showPhone, openAt(5)]],
  [open, signInReturned(2, 'google-drive'), open, [refuse(another)]],
  [open, keepFailed(4), closedWith(p), [closeSession(4), showPhone]],
  [open, edited, openWith(saving)],
  [open, news(7, { kind: 'saving' }), openWith(saving)],
  [openWith(saving), news(7, { kind: 'saved' }), openWith(clean(t1))],
  [openWith(saving), news(7, { kind: 'synced' }), openWith(clean(t1))],
  [open, news(7, failed(full)), openWith(failed(full))],
  [open, news(7, { kind: 'changed', view }), open, [showCloud]],
  [open, syncStarted, openWith(saving)],
  [openWith(saving), syncEnded(7, done), openWith(clean(t1))],
  [openWith(saving), syncEnded(7, failed(p)), openWith(failed(p))],
  [openWith(clean(t0)), eraseEnded(7, failed(p)), openWith(failed(p))],
  [openWith(saving), eraseEnded(7, done), openWith(clean(t1))],
  [openWith(failed(full)), eraseEnded(7, failed(p)), openWith(failed(full))],
  [open, disconnectStarted, closingAt(5)],

  ...drop(closing, [launched('dropbox'), keepFailed(4), openStarted, edited,
    opened(3), openFailed(3), news(7, { kind: 'synced' }),
    syncStarted, syncEnded(7, done), eraseEnded(7, done),
    disconnectEnded(3), closeFailed(3)]),
  [closing, signInStarted('dropbox'), closing, [cancel]],
  [closing, disconnectStarted, closing, [cancel]],
  [closing, signInReturned(4, 'dropbox'), closing, [cancel]],
  [closing, disconnectEnded(4), phoneAt(4)],
  [closing, disconnectEnded(4, 'copied'), phoneAt(4, 'dropbox')],
  [closing, disconnectEnded(4, 'unreachable'), phoneAt(4)],
  [closing, closeFailed(4), closedWith(null, 4, 4), [showPhone]],
  [closingAt(4, true), closeFailed(4), closedWith(null, 4, 4, true), [showPhone]],
  [closingAt(4, true), disconnectEnded(4), phoneAt(4)],
];

const STATUSES: [CloudConnection, boolean, CloudStatus][] = [
  [phone, false, { kind: 'onPhone' }],
  [phone, true, { kind: 'onPhone' }],
  [closed, false, { kind: 'connecting' }],
  [closedWith(p), true, { kind: 'problem', problem: p }],
  [opening, true, { kind: 'connecting' }],
  [openWith(clean(t0)), false, { kind: 'synced', at: t0 }],
  [openWith(clean(t0)), true, { kind: 'saving' }],
  [openWith(saving), false, { kind: 'saving' }],
  [openWith(failed(full)), true, { kind: 'problem', problem: full }],
  [closing, true, { kind: 'disconnecting' }],
];

describe('US-25 AC11m: the phone connection, by the iPhone\'s hand-written rows', () => {
  it.each(ROWS)('%j × %j', (state, event, next, effects = []) => {
    expect(transition(state, event)).toStrictEqual({ next, effects });
  });

  it.each(STATUSES)('the status of %j, pending %s', (state, pending, status) => {
    expect(statusOf(state, pending)).toStrictEqual(status);
  });
});
