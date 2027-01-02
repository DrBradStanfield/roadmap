import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
import { it } from 'vitest';
import { ConflictError, LostUpdateError, StorageError, type StorageAdapter, type StorageOutcome } from './adapter';
import { SyncManager, type DocumentSpec } from './sync-manager';

const cwd = fileURLToPath(new URL('../../../proofs/', import.meta.url));
const lean = process.env.LEAN_BIN;
const count = 5_000;
const file = fc.record({
  clock: fc.nat(12), rows: fc.uniqueArray(fc.nat(3)), epoch: fc.nat(2), field: fc.nat(4),
});
const store = (rev: number) => file.map(file => ({ rev, file }));
const read = fc.oneof(
  { weight: 10, arbitrary: fc.constant('ok') },
  { weight: 5, arbitrary: fc.constantFrom('conflict', 'refused', 'unanswered', 'missing', 'invalid') },
);
const turn = (rev: number) => fc.record({
  before: fc.option(store(rev), { freq: 2 }),
  read,
  race: fc.option(store(rev + 1), { freq: 4 }),
  gap: fc.option(store(rev + 2), { freq: 8 }),
  reply: fc.constantFrom('ok', 'ok', 'ok', 'ok', 'ok', 'conflict', 'conflict', 'conflict',
    'refused', 'unanswered', 'unknown', 'lost', 'overwritten'),
  written: fc.option(file),
  after: fc.option(store(rev + 4), { freq: 2 }),
  check: read,
});
const script = fc.record({
  start: store(1), opening: fc.oneof(fc.constant('ok'), read),
  turns: fc.tuple(turn(2), turn(7), turn(12), turn(17), turn(22)),
  verify: fc.constantFrom(true, true, true, true, false),
});
type Input = typeof script extends fc.Arbitrary<infer T> ? T : never;
type Snapshot = Input['start']['file'];
type Copy = Snapshot & { meta: { lamport: number } };
const copy = (f: Snapshot): Copy => ({ ...f, meta: { lamport: f.clock } });
const snapshot = ({ rows, meta, epoch, field }: Copy) => ({ rows, clock: meta.lamport, epoch, field });
const empty = { rev: 0, file: { rows: [], clock: 0, field: 0, epoch: 0 } };

function failure(outcome: StorageOutcome) {
  return new StorageError('', undefined, undefined, undefined, undefined, outcome);
}

const doc: DocumentSpec<Copy> = {
  fileName: 'sync',
  migrate(raw) {
    if (raw === 'invalid') throw failure('refused');
    return (raw as Copy | null) ?? copy(empty.file);
  },
  merge: (a, b) => copy({
    clock: Math.max(a.meta.lamport, b.meta.lamport) + 1,
    rows: [...new Set([...a.rows, ...b.rows])].sort((x, y) => x - y),
    epoch: Math.max(a.epoch, b.epoch), field: Math.max(a.field, b.field),
  }),
  rowIds: f => f.rows.map(String),
  lostWrite: (a, b) => b.epoch < a.epoch ? 'epoch' : null,
  holds: (b, g) => b.field >= g.field,
};

async function example(input: Input) {
  let store = input.start;
  const writes: unknown[] = [];
  const reads = input.turns.map(t => () => {
    store = t.before ?? store;
    return read(t.read);
  });
  reads.unshift(() => read(input.opening));

  function read(kind: string) {
    if (kind === 'conflict') throw new ConflictError();
    if (kind === 'unanswered') throw failure('no-answer');
    if (kind === 'refused') throw failure('refused');
    if (kind === 'missing') store = empty;
    return { body: kind === 'invalid' ? 'invalid' : store.rev ? copy(store.file) : null,
      version: store.rev ? String(store.rev) : null };
  }

  const adapter: StorageAdapter = {
    id: 'memory', label: '',
    async read() { return reads.shift()!(); },
    async write(_, body, version) {
      const t = input.turns[input.turns.length - reads.length - 1]!;
      const request = { base: store, version: Number(version), body: snapshot(body as Copy) };
      store = t.race ?? store;
      const reply = version === (store.rev ? String(store.rev) : null) ? t.reply : 'conflict';
      store = t.gap ?? store;
      switch (reply) {
        case 'refused': case 'unanswered': case 'conflict':
          writes.push([request, 'rejected']);
          if (reply === 'conflict') throw new ConflictError();
          throw failure(reply === 'refused' ? 'refused' : 'no-answer');
        case 'unknown':
          writes.push([request, 'uncertain']);
          throw failure('may-have-landed');
      }
      store = { rev: store.rev + 1, file: t.written ?? request.body };
      if (reply === 'lost') {
        writes.push([request, 'uncertain']);
        throw failure('may-have-landed');
      }
      writes.push([request, { landed: { actual: store } }]);
      if (reply === 'overwritten') {
        store = t.after ?? store;
        throw new LostUpdateError('');
      }
      reads.unshift(() => {
        store = t.after ?? store;
        return read(t.check);
      });
      return { version: String(store.rev), ...(t.written && { written: copy(t.written) }) };
    },
    async readDocument() { throw new Error(); },
    async writeDocument() { throw new Error(); },
  };
  const manager = new SyncManager(adapter, '', { ...doc, verify: input.verify });
  try {
    const f = await manager.load();
    const saved = await manager.save({ ...f, rows: [...f.rows, 9], field: f.field + 1 });
    return { store, writes, result: { saved: {
      file: snapshot(saved.file), version: Number(saved.version), attempts: saved.attempts,
      verified: saved.verified ? snapshot(saved.verified) : null,
    } } };
  } catch (error) {
    if (!(error instanceof StorageError || error instanceof ConflictError)) throw error;
    const why = error instanceof ConflictError ? 'conflict' : error.outcome === 'may-have-landed'
      ? 'unclear' : error.outcome === 'no-answer' ? 'unanswered' : 'refused';
    return { store, writes, result: { failed: { why } } };
  }
}

it.skipIf(!lean)(`US-10 Lean sync model matches ${count} scripts with LEAN_BIN`, async () => {
  const inputs = await fc.sample(script, { seed: 1006, numRuns: count });
  const start = { ...empty, rev: 1 };
  type Turn = Input['turns'][number];
  const step: Turn = {
    before: null, read: 'ok', race: null, gap: null, reply: 'ok', written: null, after: null, check: 'ok',
  };
  const later = { rev: 4, file: { ...empty.file, rows: [9, 8], clock: 2 } };
  const table: Partial<Turn>[][] = [
    [{ race: later }, {}], [{ reply: 'lost' }], [{ reply: 'unknown' }],
    [{ reply: 'overwritten' }, { reply: 'refused' }],
    [{ after: later }], [{ after: { ...later, file: { ...later.file, field: 2 } } }],
    Array<Turn>(5).fill({ ...step, reply: 'conflict' }),
    Array<Turn>(5).fill({ ...step, reply: 'overwritten' }),
  ];
  for (const row of table) {
    const at = (i: number) => ({ ...step, ...row[i] });
    inputs.push({ start, opening: 'ok', turns: [at(0), at(1), at(2), at(3), at(4)], verify: true });
  }
  const scripts = inputs.map(x => JSON.stringify(x));
  const run = spawnSync(lean!, ['--run', 'Sync.lean'], {
    cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
    input: scripts.join('\n') + '\n',
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(run.stderr || run.stdout.slice(0, 500));
  const lines = run.stdout.trim().split('\n');
  if (lines.length !== inputs.length) throw new Error(`Received ${lines.length} answers`);
  for (const [i, input] of scripts.entries()) {
    const expected = await example(JSON.parse(input));
    if (!isDeepStrictEqual(JSON.parse(lines[i]!), expected)) throw new Error(`Sync differs at case ${i}`);
  }
}, 60_000);
