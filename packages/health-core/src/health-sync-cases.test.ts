/** US-72 AC23. Regenerate with vitest -u, check each changed case in Swift, then update tableSHA256. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readCode } from '../../../tests/source-code.mjs';
import {
  eraseGate, healthRun, owing, owingWritten, passing, paying, showsFooter,
  type HealthEvent, type HealthRun, type Owed,
} from './health-sync';

const states: Record<string, HealthRun> = {
  unavailable: { kind: 'unavailable' },
  disconnected: { kind: 'disconnected' },
  new: { kind: 'idle', outcome: { kind: 'notYet' } },
  current: { kind: 'idle', outcome: { kind: 'upToDate', at: 1000 } },
  denied: { kind: 'idle', outcome: { kind: 'notAllowed' } },
  locked: { kind: 'idle', outcome: { kind: 'waitingForUnlock' } },
  failed: { kind: 'idle', outcome: { kind: 'failed', message: 'previous' } },
  running: { kind: 'running', queued: false },
  queued: { kind: 'running', queued: true },
  stopping: { kind: 'stopping' },
};

const events: Record<string, HealthEvent> = {
  connected: { type: 'trigger', connected: true },
  disconnected: { type: 'trigger', connected: false },
  current: { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'upToDate', at: 2000 } } },
  denied: { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'notAllowed' } } },
  notYet: { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'notYet' } } },
  waiting: { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'waitingForUnlock' } } },
  doneFailed: { type: 'passEnded', end: { kind: 'done', outcome: { kind: 'failed', message: 'done' } } },
  moved: { type: 'passEnded', end: { kind: 'moved' } },
  locked: { type: 'passEnded', end: { kind: 'locked' } },
  failed: { type: 'passEnded', end: { kind: 'failed', message: 'refused' } },
  gateClosed: { type: 'gateClosed' },
  disconnect: { type: 'disconnect', wasConnected: true },
  alreadyOff: { type: 'disconnect', wasConnected: false },
  connectFailed: { type: 'connectFailed', message: 'sheet failed' },
};

const cases = Object.entries(states).flatMap(([state, from]) => Object.entries(events).map(([event, on]) => {
  const { next, effects } = healthRun(from, on);
  return { state, event, next, effects, passing: passing(next) };
}));

const gates = [false, true].flatMap(connected =>
  [null, { source: 'phone', epoch: 2 }, { source: 'cloud', epoch: 2 }].flatMap(seen =>
    [1, 2, 3].map(epoch => {
      const record = { source: 'phone', epoch };
      return { connected, seen, record, decision: eraseGate(connected, seen, record) };
    })));

const lists: Owed[] = [{ ids: {}, failedPays: 0 }];
for (const failedPays of [0, 1, 2, 3]) {
  lists.push({ ids: { a: 2 }, failedPays }, { ids: { a: 2, b: 1 }, failedPays });
}
const batches: Owed['ids'][] = [{}, { a: 1 }, { a: 2 }, { a: 3 }, { c: 1 }, { a: 2, b: 1 }, { a: 1, b: 1 }];
const owed = lists.flatMap(from => batches.map(batch => ({
  from, batch, footer: showsFooter(from), written: owingWritten(from, batch), paid: paying(from, batch),
  saves: Object.entries(batch).map(([id, version]) => ({ id, version, next: owing(from, id, version) })),
})));

function print() {
  const named = (rows: object) => Object.entries(rows).map(([name, row]) => `    ${JSON.stringify(name)}: ${JSON.stringify(row)}`).join(',\n');
  const lines = (rows: object[]) => rows.map(row => `    ${JSON.stringify(row)}`).join(',\n');
  return `{
  "reference": "packages/health-core/src/health-sync.ts",
  "states": {\n${named(states)}\n  },
  "events": {\n${named(events)}\n  },
  "cases": [\n${lines(cases)}\n  ],
  "gates": [\n${lines(gates)}\n  ],
  "owed": [\n${lines(owed)}\n  ]
}\n`;
}

describe('US-72 AC23: the phone health sync table', () => {
  it('covers the grids and equals the committed table', async () => {
    expect(cases).toHaveLength(Object.keys(states).length * Object.keys(events).length);
    expect(gates).toHaveLength(18);
    expect(owed).toHaveLength(63);
    await expect(print()).toMatchFileSnapshot('./__fixtures__/health-sync-cases.json');
  });

  it('reads back unchanged from JSON', () => {
    for (const value of [states, events, cases, gates, owed]) expect(JSON.parse(JSON.stringify(value))).toStrictEqual(value);
  });

  it('leaves the state unchanged', () => {
    for (const state of Object.values(states)) {
      const before = structuredClone(state);
      for (const event of Object.values(events)) healthRun(state, event);
      expect(state).toStrictEqual(before);
    }
  });

  it('matches the hash checked in Swift', () => {
    const hash = createHash('sha256').update(readFileSync(join(__dirname, '__fixtures__/health-sync-cases.json'))).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/HealthSyncTableTests.swift'));
    expect(/static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1]).toBe(hash);
  });
});
