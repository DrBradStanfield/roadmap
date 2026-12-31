/**
 * The phone connection's case table (US-25 AC11m, US-52 AC18): every state below against every event below, generated
 * by the reference `transition`. CloudConnectionTableTests.swift replays all of it.
 *
 * After a change to the reference: regenerate with `npx vitest run <this file> -u`, check CloudConnection.swift against
 * each changed case, then set `tableSHA256` in CloudConnectionTableTests.swift to `shasum -a 256` of the new table.
 *
 * The connected states are at attempt 4 with sign-in key 2, and an open one shows session 7. An opening one holds news
 * for session 9.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import {
  signInKey, statusOf, transition,
  type CloudConnection, type CloudEvent, type CloudNews, type CloudOutcome, type CloudProblem, type CloudProvider, type CloudSave, type CloudView,
} from './cloud-connection';

const T0 = 1_000_000;
const T1 = 2_000_000;
const unreachable: CloudProblem = { kind: 'unreachable' };
const full: CloudProblem = { kind: 'storage-full' };
const tooNew: CloudProblem = { kind: 'too-new', eraseEpoch: 3, phase: 'open' };
const view: CloudView = { record: '{}', erase: 'e', session: 9 };
const laterView: CloudView = { record: '{"later":1}', erase: 'f', session: 9, order: 5, eraseEpoch: 1 };

const at4 = { provider: 'dropbox', attempt: 4, connectedAt: 2 } as const;
type Opening = Extract<CloudConnection, { kind: 'opening' }>;
const opening = (x: Partial<Opening> = {}): Opening =>
  ({ kind: 'opening', ...at4, firstConnect: false, tries: 1, editsSince: 0, held: { news: {}, failures: {} }, ...x });
const open = (save: CloudSave, provider: CloudProvider = 'dropbox'): CloudConnection => ({ kind: 'open', ...at4, provider, session: 7, save });

const STATES: Record<string, CloudConnection> = {
  phone0: { kind: 'phone', attempt: 0, copiedFrom: null },
  phone4: { kind: 'phone', attempt: 4, copiedFrom: null },
  phoneCopied: { kind: 'phone', attempt: 4, copiedFrom: 'dropbox' },
  closed: { kind: 'closed', ...at4, firstConnect: false, problem: null },
  closedProblem: { kind: 'closed', ...at4, firstConnect: false, problem: tooNew },
  closedFirst: { kind: 'closed', ...at4, firstConnect: true, problem: unreachable },
  opening: opening(),
  openingFirst: opening({ firstConnect: true }),
  openingEditedTry1: opening({ firstConnect: true, editsSince: 1 }),
  openingEditedTry2: opening({ tries: 2, editsSince: 2, held: { news: { 9: view }, failures: {} } }),
  openingEditedTry3: opening({ tries: 3, editsSince: 1 }),
  openingHeld: opening({ held: { news: { 9: view }, failures: { 9: full } } }),
  openClean: open({ kind: 'clean', at: T0 }),
  openCleanDrive: open({ kind: 'clean', at: T0 }, 'google-drive'),
  openSaving: open({ kind: 'saving' }),
  openFailed: open({ kind: 'failed', problem: full }),
  closing: { kind: 'closing', provider: 'dropbox', attempt: 4, firstConnect: false },
  closingFirst: { kind: 'closing', provider: 'dropbox', attempt: 4, firstConnect: true },
};

const NEWS: Record<string, CloudNews> = {
  Saving: { kind: 'saving' },
  Saved: { kind: 'saved' },
  Synced: { kind: 'synced' },
  SyncedRead: { kind: 'syncedRead' },
  Failed: { kind: 'failed', problem: tooNew },
  Changed: { kind: 'changed', view: laterView },
  Other: { kind: 'other' },
};
const OUTCOMES: Record<string, CloudOutcome> = {
  Done: { kind: 'done' },
  Waiting: { kind: 'waiting' },
  Failed: { kind: 'failed', problem: unreachable },
};
const PROVIDERS: Record<string, CloudProvider> = { Dropbox: 'dropbox', Drive: 'google-drive' };

const each = <T>(values: Record<string, T>, make: (name: string, value: T) => Record<string, CloudEvent>) =>
  Object.assign({}, ...Object.entries(values).map(([name, value]) => make(name, value))) as Record<string, CloudEvent>;

const EVENTS: Record<string, CloudEvent> = {
  launchedNone: { type: 'launched', provider: null, firstConnect: false },
  launchedNoneFirst: { type: 'launched', provider: null, firstConnect: true },
  ...each(PROVIDERS, (name, provider) => ({
    [`launched${name}`]: { type: 'launched', provider, firstConnect: false },
    [`launched${name}First`]: { type: 'launched', provider, firstConnect: true },
    [`signInStarted${name}`]: { type: 'signInStarted', provider },
    ...Object.fromEntries([0, 1, 2, 3, 4].map((key) => [`signInReturned${name}Key${key}`, { type: 'signInReturned', key, provider, otherAccount: false }])),
    ...Object.fromEntries([1, 2, 4].map((key) => [`signInReturned${name}Key${key}Other`, { type: 'signInReturned', key, provider, otherAccount: true }])),
  })),
  keepFailedOnFile: { type: 'keepFailed', attempt: 4, problem: unreachable, onFile: true },
  keepFailedOffFile: { type: 'keepFailed', attempt: 4, problem: unreachable, onFile: false },
  keepFailedStale: { type: 'keepFailed', attempt: 3, problem: unreachable, onFile: true },
  openStarted: { type: 'openStarted' },
  edited: { type: 'edited' },
  opened9: { type: 'opened', attempt: 4, session: 9, at: T1 },
  opened8: { type: 'opened', attempt: 4, session: 8, at: T1 },
  openedStale: { type: 'opened', attempt: 3, session: 9, at: T1 },
  openFailed: { type: 'openFailed', attempt: 4, problem: unreachable },
  openFailedStale: { type: 'openFailed', attempt: 3, problem: unreachable },
  ...each(NEWS, (name, news) => ({
    [`news7${name}`]: { type: 'news', session: 7, news, at: T1 },
    [`news9${name}`]: { type: 'news', session: 9, news, at: T1 },
  })),
  syncStarted: { type: 'syncStarted' },
  ...each(OUTCOMES, (name, outcome) => ({
    [`syncEnded7${name}`]: { type: 'syncEnded', session: 7, outcome, at: T1 },
    [`eraseEnded7${name}`]: { type: 'eraseEnded', session: 7, outcome, at: T1 },
  })),
  syncEnded9Done: { type: 'syncEnded', session: 9, outcome: { kind: 'done' }, at: T1 },
  eraseEnded9Done: { type: 'eraseEnded', session: 9, outcome: { kind: 'done' }, at: T1 },
  disconnectStarted: { type: 'disconnectStarted' },
  disconnectEnded: { type: 'disconnectEnded', attempt: 4, close: null },
  disconnectEndedNone: { type: 'disconnectEnded', attempt: 4, close: 'none' },
  disconnectEndedClosed: { type: 'disconnectEnded', attempt: 4, close: 'closed' },
  disconnectEndedCopied: { type: 'disconnectEnded', attempt: 4, close: 'copied' },
  disconnectEndedUnreachable: { type: 'disconnectEnded', attempt: 4, close: 'unreachable' },
  disconnectEndedStale: { type: 'disconnectEnded', attempt: 3, close: 'copied' },
  closeFailed: { type: 'closeFailed', attempt: 4 },
  closeFailedStale: { type: 'closeFailed', attempt: 3 },
};

const cases = Object.entries(STATES).flatMap(([state, from]) => Object.entries(EVENTS).map(([event, on]) => {
  const { next, effects } = transition(from, on);
  return { state, event, next, effects, status: statusOf(next, false), statusPending: statusOf(next, true), signInKey: signInKey(next) };
}));

/** One state, event or case to a line, so a changed case is one changed line. */
function print() {
  const named = (rows: object) => Object.entries(rows).map(([name, row]) => `    ${JSON.stringify(name)}: ${JSON.stringify(row)}`).join(',\n');
  return `{
  "reference": "packages/health-core/src/cloud-connection.ts transition",
  "states": {\n${named(STATES)}\n  },
  "events": {\n${named(EVENTS)}\n  },
  "cases": [\n${cases.map((row) => `    ${JSON.stringify(row)}`).join(',\n')}\n  ]
}\n`;
}

describe('US-25 AC11m, US-52 AC18: the phone connection case table, generated from the reference transition', () => {
  it('covers every state against every event and equals the committed table', async () => {
    expect(cases).toHaveLength(Object.keys(STATES).length * Object.keys(EVENTS).length);
    await expect(print()).toMatchFileSnapshot('./__fixtures__/cloud-connection-cases.json');
  });

  it('every state, event and case reads back as itself from JSON', () => {
    for (const value of [STATES, EVENTS, cases]) expect(JSON.parse(JSON.stringify(value))).toStrictEqual(value);
  });

  it('a step leaves the state it was given unchanged', () => {
    for (const [name, state] of Object.entries(STATES)) {
      const before = structuredClone(state);
      for (const event of Object.values(EVENTS)) transition(state, event);
      expect(state, name).toStrictEqual(before);
    }
  });

  it('matches the hash the iPhone\'s port was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/cloud-connection-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/CloudConnectionTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: check CloudConnection.swift against each changed case, then update tableSHA256').toBe(hash);
  });
});
