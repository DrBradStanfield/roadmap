import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bytes, file, live, now, result } from './cloud-inbox.test-helpers';
import { core, DAY } from './import-review.test-helpers';
import { InboxSession, type InboxPorts } from './inbox-session';

type Failure = 'daily_limit' | 'inbox_limit' | 'rate_limit' | 'busy' | 'offline' | 'failed-download';
export const cases: {
  checks: Array<{ name: string; initial: number; files: number; reads: number; waiting: number;
    backlog: number; known?: boolean; press?: boolean; failWrite?: boolean; parallel?: boolean }>;
  refused: Failure[];
  notices: string[];
  interruptions: string[];
  steps: { step: string; phase: string; reads: number }[];
} = JSON.parse(readFileSync(join(__dirname, '__fixtures__/inbox-cases.json'), 'utf8'));

export function device() {
  const d = {
    ...live, now, count: 0, ledger: null as unknown, trace: [] as string[], sent: [] as string[],
    failure: null as Failure | 'unreadable' | 'network' | null, changed: false, missing: false,
    failWrite: false, hook: (_step: string) => {}, pages: false,
  };
  const hit = (step: string) => { d.trace.push(step); d.hook(step); };
  const io: InboxPorts = {
    platform: 'web', now: () => d.now, live: () => ({ account: d.account, record: d.record }),
    async load() { const book = d.ledger; hit('restore'); return book; },
    async store(book, current) {
      const last = book.kind === 'listed' ? book.entries[book.entries.length - 1]?.status : null;
      hit(book.kind === 'unlisted' ? 'enable' : last === 'claimed' ? 'claim' : last === 'waiting' ? 'results'
        : last === 'done' ? 'landed' : 'listed');
      if (d.failWrite && last === 'claimed') throw Error();
      if (current()) d.ledger = JSON.parse(JSON.stringify(book));
    },
    clear() { d.ledger = null; },
    async list(cursor) {
      hit(d.pages ? cursor ? 'nextPage' : 'firstPage' : 'list');
      return d.pages && !cursor ? { files: [], cursor: 'next' }
        : { files: Array.from({ length: d.count }, (_, i) => file(i + 1)) };
    },
    async download(id, rev) {
      hit(rev ? 'download' : 'verify');
      if (d.failure === 'failed-download') return d.failure;
      if (!rev && d.missing) return 'missing';
      return { id, rev: rev ?? 'b', bytes: Uint8Array.of(d.changed ? 99 : Number(id), rev ? 1 : 0), mimeType: 'application/pdf' };
    },
    async hash(data) { hit(data[1] ? 'hash' : 'rehash'); return bytes(data[0]).sha256; },
    async read(f, original, options) {
      if (!options.inbox || !options.current()) throw Error();
      d.sent.push(bytes(original.bytes[0]).sha256);
      hit('read');
      return d.failure && d.failure !== 'failed-download' ? { failure: d.failure }
        : { extraction: { ...result.extraction, reportDate: f.id === '1' ? DAY : '2026-10-31', values: [core()] } };
    },
    async writeOriginal() { hit('original'); },
    async commit(apply, erase, current) {
      hit('commit');
      if (!current()) return false;
      d.record = apply(d.record).file;
      return true;
    },
  };
  return Object.assign(d, { io, session: () => new InboxSession(io) });
}
