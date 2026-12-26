import type { InboxPorts } from './inbox-session';
import { TRANSFER_DEADLINE_MS } from './transfer-deadline';
import { DOWNLOAD_URL, LIST_URL, LIST_CONTINUE_URL, request, parseApiResult, dropboxApiArg, errorSummary, expectNotFound } from './dropbox-request';
import * as z from './zod';

const page = () => z.object({ entries: z.array(z.unknown()), has_more: z.boolean(), cursor: z.optional(z.string()) });
// A folder, or a file Dropbox cannot hand over (a Paper doc has no hash), does not match and is skipped.
const entry = () => z.object({ '.tag': z.literal('file'), name: z.string(), id: z.string(), rev: z.string(), size: z.int(), content_hash: z.string() });

function inboxPage(data: unknown) {
  const p = page().parse(data), file = entry();
  if (p.has_more && !p.cursor) throw Error();
  return {
    files: p.entries.flatMap(data => {
      const e = file.safeParse(data).data;
      return e ? [{ id: e.id, name: e.name, size: e.size, rev: e.rev, contentHash: e.content_hash }] : [];
    }),
    cursor: p.has_more ? p.cursor : undefined,
  };
}

export function dropboxInbox(live: InboxPorts['live'], access: () => Promise<string>, folders = () => true): Pick<InboxPorts, 'list' | 'create' | 'download'> {
  async function token(account: string, download = false) {
    const value = await access(), current = live();
    if (current?.account !== account || download && current.record.profile.inbox !== true) throw Error('Inbox unavailable');
    return value;
  }
  return {
    create: async account => createInbox(await token(account)),
    list: async (account, cursor) => listInbox(await token(account), cursor, cursor ? undefined : folders()),
    download: async (account, id, rev) => downloadInbox(await token(account, true), id, rev),
  };
}

export async function createInbox(token: string) {
  const res = await inboxRpc(token, 'https://api.dropboxapi.com/2/files/create_folder_v2', { path: '/Inbox' });
  if (res.status === 409 && /^path\/conflict\/folder\b/.test(errorSummary(await res.text()) ?? '')) return;
  if (!res.ok) throw new Error('Dropbox folder unavailable');
}

function inboxRpc(token: string, url: string, body: object) {
  return request(url, { method: 'POST', body: JSON.stringify(body),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } });
}

export async function listInbox(token: string, cursor?: string, recursive = true) {
  const res = await (cursor ? inboxRpc(token, LIST_CONTINUE_URL, { cursor })
    : inboxRpc(token, LIST_URL, { path: '/Inbox', recursive }));
  if (res.status === 409 && !cursor) {
    await expectNotFound(res, 'list');
    return { files: [], missing: true as const };
  }
  if (!res.ok) throw new Error('Dropbox listing unavailable');
  return inboxPage(await res.json());
}

export async function downloadInbox(token: string, id: string, rev?: string) {
  const res = await request(DOWNLOAD_URL, { method: 'POST', timeoutMs: TRANSFER_DEADLINE_MS.document,
    headers: { Authorization: 'Bearer ' + token, 'Dropbox-API-Arg': dropboxApiArg({ path: rev ? 'rev:' + rev : id }) } });
  if (res.status === 409) {
    await expectNotFound(res, 'download');
    return 'missing' as const;
  }
  if (!res.ok) return 'failed-download' as const;
  const meta = parseApiResult(res);
  if (meta?.id !== id || typeof meta.rev !== 'string') return 'failed-download' as const;
  return { id, rev: meta.rev, bytes: new Uint8Array(await res.arrayBuffer()), mimeType: res.headers.get('content-type') ?? '' };
}
