/** The Inbox's fakes (US-82 AC13): a Dropbox with an Inbox folder, and Swift's port with its list file. */
import { createHash } from 'node:crypto';
import type { UploadState } from '../../packages/health-core/src/upload-flow';
import { FakeDropbox, phone, recordWith, type Engine } from './cloud.test-helpers';
import type { InboxAnswer } from './contract-inbox';

export const sha = (text: string) => createHash('sha256').update(text).digest('hex');

export class InboxDropbox extends FakeDropbox {
  inbox: { id: string; name: string; text: string }[] = [];
  folderMade = false;
  calls: string[] = [];

  add(...ids: number[]) { this.inbox.push(...ids.map(id => ({ id: `id:${id}`, name: `${id}.pdf`, text: `file ${id}` }))); }

  override answer(url: string, headers: Record<string, string>, body: string | null): ReturnType<FakeDropbox['answer']> {
    const ok = (json: object) => ({ status: 200, headers: {}, body: JSON.stringify(json) });
    if (url.endsWith('/files/create_folder_v2')) {
      this.calls.push('create');
      if (this.folderMade) return { status: 409, headers: {}, body: '{"error_summary":"path/conflict/folder/"}' };
      this.folderMade = true;
      return ok({});
    }
    if (url.endsWith('/files/list_folder')) {
      this.calls.push('list');
      return ok({ has_more: false, entries: this.inbox.map(({ id, name, text }) =>
        ({ '.tag': 'file', id, name, rev: 'a', size: text.length, content_hash: sha('listed ' + text) })) });
    }
    const { path } = JSON.parse(headers['dropbox-api-arg']) as { path: string };
    const file = this.inbox.find(f => f.id === path) ?? (path.startsWith('rev:') ? this.inbox[this.asked++ % this.inbox.length] : undefined);
    if (!file) return super.answer(url, headers, body);
    this.calls.push('download');
    return { status: 200, headers: { 'Dropbox-API-Result': JSON.stringify({ id: file.id, rev: 'a' }), 'Content-Type': 'application/pdf' }, body: file.text };
  }
  /** A `rev:` download names no id: the fake answers the files in turn, from `asked`. */
  asked = 0;
}

const value = { metric: 'ldl', valueSI: 3.1, displayValue: 3.1, displayUnit: 'mmol/L', displaySystem: 'si', confidence: 'high' };
export const lab = (reportDate: string) => ({ classification: 'lab_report', reportDate, values: [value], additionalValues: [], unrecognized: [], document: null });

export function swiftPort() {
  const state = {
    agreed: false, account: 'one' as string | null, list: null as string | null, reads: [] as string[], flags: [] as object[], cancelled: [] as string[], views: [] as InboxAnswer[],
    originals: new Map<string, string>(), forgotten: 0, usage: [] as string[], failing: '' as string,
    /** How a read ends; undefined: only when the test calls `ends`. */
    end: (n: number): object | undefined => ({ line: JSON.stringify({ status: 200, body: { success: true, data: lab(`2026-10-${10 + n}`) } }), pages: { count: 1, truncated: false } }),
    ends: [] as ((answer: string) => void)[],
  };
  const port = (request: string, bytes?: ArrayBuffer, done?: (answer: string) => void): string => {
    const asked = JSON.parse(request) as { kind: string; text: string; id: string; answer: InboxAnswer; flags: object };
    const text = () => {
      if (Object.prototype.toString.call(bytes) !== '[object ArrayBuffer]') throw Error('not an ArrayBuffer');
      return Buffer.from(new Uint8Array(bytes!)).toString();
    };
    if (state.failing === asked.kind) return '{"error":"test"}';
    switch (asked.kind) {
      case 'agreed': return JSON.stringify({ agreed: state.agreed });
      case 'account': return JSON.stringify({ account: state.account });
      case 'load': return JSON.stringify({ text: state.list });
      case 'save': state.list = asked.text; break;
      case 'remove': state.list = null; break;
      case 'hash': return JSON.stringify({ hash: sha(text()) });
      case 'read': {
        state.reads.push(text());
        state.flags.push(asked.flags);
        state.ends.push(done!);
        const end = state.end(state.reads.length);
        if (end) setImmediate(() => done!(JSON.stringify(end)));
        break;
      }
      case 'cancelRead': state.cancelled.push(asked.id); break;
      case 'original': state.originals.set(asked.id, text()); break;
      case 'forget': state.forgotten += 1; state.originals.clear(); break;
      case 'usage': state.usage.push(request); break;
      case 'view': state.views.push(asked.answer); break;
      default: throw Error(asked.kind);
    }
    return '{}';
  };
  return { state, port };
}

export type InboxEngine = Engine & { inboxStart(port: unknown): string; inboxRunJson(request: string): Promise<string>;
  uploadStepJson(state: string, event: string, record: string, device: string): string;
  uploadSaveJson(state: string, record: string, erase: string, now: string, device: string, originals: string, read: (id: string) => unknown): Promise<string> };

/** A phone on `dropbox` with the Inbox's port, its record open. `swift` is the disk a relaunch keeps. */
export async function inboxPhone(dropbox = new InboxDropbox(), swift = swiftPort(), provider = 'dropbox') {
  if (!dropbox.file) dropbox.put(await recordWith(['2026-10-01'], 'web'));
  const { engine: plain, state } = await phone(dropbox);
  const engine = plain as InboxEngine;
  engine.inboxStart(swift.port);
  const opened = provider === 'dropbox' ? JSON.parse(await engine.cloudOpen(provider, 'phone', false, false)) as { erase: string } : null;
  const ask = async (kind: string, more: object = {}) => JSON.parse(await engine.inboxRunJson(JSON.stringify({ kind, ...more }))) as InboxAnswer;
  return { dropbox, swift, port: swift.state, engine, state, ask, erase: opened?.erase ?? '',
    entries: () => (JSON.parse(swift.state.list!) as { entries: { status: string; failures?: number }[] }).entries,
    /** The Inbox on, with `count` read files waiting. */
    async waiting(count = 1) {
      await ask('enable');
      dropbox.add(...Array.from({ length: count }, (_, i) => i + 1));
      return ask('open');
    } };
}
export const stateOf = (answer: InboxAnswer) => JSON.parse(answer.review!.state) as Extract<UploadState, { phase: 'open' }>;
