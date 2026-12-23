import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytes, file, live, now, result } from './cloud-inbox.test-helpers';
import { core, DAY } from './import-review.test-helpers';
import { InboxSession, type InboxPorts } from './inbox-session';

type Failure = 'network' | 'server_error' | 'dropped' | 'timeout' | 'unreachable' | 'app_refused' | 'cannot_attest' | 'attest_failed' | 'key_refused' | 'key_rate_limit' | 'no_credit' | 'daily_limit' | 'inbox_limit' | 'rate_limit' | 'busy' | 'offline' | 'failed-download';
export const cases: {
  checks: Array<{ name: string; files: number; reads: number; waiting: number;
    known?: boolean; failWrite?: boolean; parallel?: boolean }>;
  refused: Failure[];
  notices: string[];
  interruptions: string[];
  steps: { step: string; phase: string; reads: number }[];
} = JSON.parse(readFileSync(join(__dirname, '__fixtures__/inbox-cases.json'), 'utf8'));

export function device() {
  const d = {
    ...live, record: { ...live.record, profile: { updatedAt: now } as typeof live.record.profile }, now, review: null as Parameters<InboxPorts['openReview']>[0] | null, count: 0, ledger: null as unknown, trace: [] as string[], sent: [] as string[],
    failure: null as Failure | 'unreadable' | 'network' | null, changed: false, missing: false,
    failWrite: false, hook: (_step: string) => {}, pages: false,
  };
  const hit = (step: string) => { d.trace.push(step); d.hook(step); };
  let revision = 0;
  const verifying = new WeakSet<Uint8Array>();
  let locked = false;
  const io: InboxPorts = {
    async create() { hit('create'); },
    agreed: () => false,
    write(inbox) { d.record = { ...d.record, profile: { ...d.record.profile, inbox } }; return true; },
    openReview(event) { d.review = event; return true; },
    discardReview() { d.review = null; },
    async exclusive(work) {
      if (locked) return false;
      locked = true;
      try { await work(); return true; } finally { locked = false; }
    },
    revision: () => String(++revision),
    platform: 'web', now: () => d.now, live: () => ({ account: d.account, record: d.record }),
    async load() { const book = d.ledger; hit('restore'); return book; },
    async store(book, previous) {
      const last = book.kind === 'listed' ? book.entries[book.entries.length - 1]?.status : null;
      hit(last === 'waiting' ? 'results'
        : last === 'done' ? 'done' : 'listed');
      if (d.failWrite && last === 'waiting') throw Error();
      if (((d.ledger as { revision: string } | null)?.revision ?? null) !== previous) return false;
      d.ledger = JSON.parse(JSON.stringify(book));
      return true;
    },
    async clear(consent) {
      const current = d.ledger as { account: string; erase: string } | null;
      if (!consent || (current?.account === consent.account && current.erase === consent.erase)) d.ledger = null;
    },
    async list(_account, cursor) {
      hit(d.pages ? cursor ? 'nextPage' : 'firstPage' : 'list');
      return d.pages && !cursor ? { files: [], cursor: 'next' }
        : { files: Array.from({ length: d.count }, (_, i) => file(i + 1)) };
    },
    async download(_account, id, rev) {
      hit(rev ? 'download' : 'verify');
      if (d.failure === 'failed-download') return d.failure;
      if (!rev && d.missing) return 'missing';
      const data = Uint8Array.of(d.changed ? 99 : Number(id), 1);
      if (!rev) verifying.add(data);
      return { id, rev: rev ?? 'b', bytes: data, mimeType: 'application/pdf' };
    },
    async hash(data) { hit(verifying.has(data) ? 'rehash' : 'hash'); return bytes(data[0]).sha256.slice(7); },
    async read(_account, f, original, options) {
      if (!options.inbox || !options.current()) throw Error();
      d.sent.push(bytes(original.bytes[0]).sha256);
      hit('read');
      return d.failure && d.failure !== 'failed-download' ? { failure: d.failure }
        : { extraction: { ...result.extraction, reportDate: f.id === '1' ? DAY : '2026-10-31', values: [core()] } };
    },
  };
  return Object.assign(d, { io, session: () => new InboxSession(io) });
}
