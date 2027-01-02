import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import { it } from 'vitest';
import { initialEraseState, transition, unreachable, type EraseEffect, type EraseEvent, type EraseState } from './erase-machine';

const cwd = fileURLToPath(new URL('../../../proofs/', import.meta.url));
const lean = process.env.LEAN_BIN;
const count = 20_000;
const ids = ['[0,null]', '[1,"a"]', '[1,"b"]', '[2,"c"]', 'invalid'] as const;
const [initial, first, second] = ids;
const pairs = [[0, 0], [1, 1], [1, 2], [2, 3], [-1, 4]];
const pair = (id: string | null) => id === null ? null : pairs[ids.findIndex(value => value === id)];
const history = fc.tuple(fc.constantFrom(...ids), fc.array(fc.nat(89), { minLength: 6, maxLength: 12 }));

function event(s: EraseState, n: number): EraseEvent {
  const identity = ids[n % ids.length]!;
  const message = String(n);
  switch (Math.floor(n / 10)) {
    case 0: return { type: 'own-start' };
    case 1: return { type: 'own-end', identity: n % 2 ? s.heard?.identity ?? identity : identity, message };
    case 2: return { type: 'own-failed', message };
    case 3: return { type: 'arrived', identity };
    case 4: return { type: 'read', identity };
    case 5: return { type: 'refused', askedUnder: identity };
    case 6: return { type: 'loaded', shown: n % 3 !== 0 };
    case 7: return { type: 'committed', identity: n % 2 ? s.shown : identity };
    default: return { type: 'read-failed', id: n % 2 ? s.reads : n % 4 };
  }
}

function encode(e: EraseEvent) {
  switch (e.type) {
    case 'own-start': return 'ownStart';
    case 'own-end': return { ownEnd: { identity: pair(e.identity), message: e.message } };
    case 'own-failed': return { ownFailed: { message: e.message } };
    case 'arrived': case 'read': case 'committed': return { [e.type]: { identity: pair(e.identity) } };
    case 'refused': return { refused: { askedUnder: pair(e.askedUnder) } };
    case 'loaded': return { loaded: { shown: e.shown } };
    case 'read-failed': return { readFailed: { id: e.id } };
  }
}

function effect(e: EraseEffect) {
  switch (e.type) {
    case 'read': return { read: { id: e.id } };
    case 'say-outcome': return { sayOutcome: { message: e.message } };
    case 'clear-drafts': return 'clearDrafts';
    case 'forget': return 'forget';
    case 'reread-refused': return 'rereadRefused';
    case 'count-remote-change': return 'countRemoteChange';
    case 'alert-refused': return 'alertRefused';
  }
}

function snapshot(s: EraseState) {
  const reach = s.heard?.reach;
  const phase = s.phase === 'idle' ? 'idle' : { erasing: { refused: pair(s.refused) } };
  const heard = s.heard && reach ? [pair(s.heard.identity),
    reach.kind === 'failed' ? 'failed' : { [reach.kind]: { id: reach.read } }] : null;
  return { phase, heard, shown: pair(s.shown), shownBy: s.shownBy, read: s.read, reads: s.reads,
    said: [...s.said].reverse().map(pair), counted: [...s.counted].reverse().map(pair), pending: pair(s.pending) };
}

const table: EraseEvent[][] = [
  [
    { type: 'loaded', shown: true }, { type: 'arrived', identity: first },
    { type: 'read-failed', id: 1 }, { type: 'refused', askedUnder: initial },
    { type: 'own-start' }, { type: 'read', identity: first },
    { type: 'own-failed', message: 'stop' }, { type: 'read', identity: first },
  ],
  [
    { type: 'own-start' }, { type: 'arrived', identity: first },
    { type: 'own-end', identity: first, message: 'end' }, { type: 'committed', identity: first },
    { type: 'read', identity: second }, { type: 'read', identity: first },
    { type: 'committed', identity: first },
  ],
];

function example([start, choices]: [string, (number | EraseEvent)[]]) {
  let state = initialEraseState(start);
  const events = [];
  const expected = [];
  for (const n of choices) {
    const e = typeof n === 'number' ? event(state, n) : n;
    events.push(encode(e));
    const step = transition(state, e);
    state = step.state;
    expected.push([snapshot(state), unreachable(state), state.read === 'shown', step.effects.map(effect)]);
  }
  return { input: { start: pair(start), events }, expected };
}

it.skipIf(!lean)(`US-16 Lean erase model matches ${count} histories with LEAN_BIN`, async () => {
  const examples = Array.from(await fc.sample(history, { seed: 1607, numRuns: count }), example);
  for (const row of table) examples.push(example([initial, row]));
  const run = spawnSync(lean!, ['--run', 'Erase.lean'], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    input: examples.map(e => JSON.stringify(e.input)).join('\n') + '\n',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(run.stderr || run.stdout.slice(0, 500));
  const lines = run.stdout.trim().split('\n');
  if (lines.length !== examples.length) throw new Error(`Received ${lines.length} answers`);
  examples.forEach(({ expected }, i) => {
    if (!isDeepStrictEqual(JSON.parse(lines[i]!), expected)) throw new Error(`Erase differs at case ${i}`);
  });
}, 60_000);
