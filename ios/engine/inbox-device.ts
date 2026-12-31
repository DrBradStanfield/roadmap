import { eraseLater } from '../../packages/health-core/src/erase-identity';
import type { RequestFlags } from '../../packages/health-core/src/upload-rules';
import * as z from '../../packages/health-core/src/zod';
import { thisPhone } from './place';

/** Swift's side: one JSON request in, one JSON answer out. A read answers later, through `done`. */
export type InboxPort = (request: string, bytes?: ArrayBuffer, done?: (answer: string) => void) => unknown;
type Request = { kind: 'account' | 'folders' | 'agreed' | 'load' | 'remove' | 'hash' | 'forget' } | { kind: 'save'; text: string }
  | { kind: 'original'; id: string; name: string; mimeType: string } | { kind: 'view'; answer: object }
  | { kind: 'usage'; name: 'inbox_enabled' | 'inbox_read' | 'inbox_saved' }
  | { kind: 'read'; id: string; name: string; timeoutMs: number; flags: RequestFlags } | { kind: 'cancelRead'; id: string };

let port: InboxPort | null = null;
export function installInboxPort(installed: InboxPort): void { port = installed; }

// The Inbox's own code, which imports the cloud's: the cloud reaches it through here.
export function inboxChanged() { ending?.changed(); }
let ending: { changed(): void; reviewBefore(erase: string): void; erased(): void; closed(): void } | null = null;
export function onInboxEnd(handlers: NonNullable<typeof ending>): void { ending = handlers; }

export const parsed = <S extends z.ZodMiniType>(answer: unknown, schema: S): z.infer<S> => {
  let raw: unknown;
  try { raw = JSON.parse(answer as string); } catch { throw Error('The Inbox answer could not be read.'); }
  const read = schema.safeParse(raw);
  // The answer may hold health data, so the error never quotes it.
  if (!read.success) throw Error('The Inbox step failed.');
  return read.data;
};

const done = z.strictObject({});
export function ask<S extends z.ZodMiniType = typeof done>(request: Request, schema?: S, bytes?: Uint8Array, answered?: (answer: string) => void): z.infer<S> {
  if (!port) throw Error('The Inbox is not started.');
  const data = bytes && bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const answer = answered ? port(JSON.stringify(request), data, answered) : data ? port(JSON.stringify(request), data) : port(JSON.stringify(request));
  return parsed(answer, schema ?? done as unknown as S);
}

const held = z.object({ revision: z.string(), account: z.string(), erase: z.string() });
const listText = () => ask({ kind: 'load' }, z.strictObject({ text: z.nullable(z.string()) })).text;
const UNREADABLE = 'unreadable';

/** The list on file, or null. A damaged one is a word no list matches, so the Inbox clears it. */
export function loadList(): unknown {
  const text = listText();
  try { return text === null ? null : JSON.parse(text); } catch { return UNREADABLE; }
}
const heldList = () => held.safeParse(loadList()).data;

export function removeList(): void {
  ask({ kind: 'remove' });
  if (listText() !== null) throw Error(`The Inbox list is still on ${thisPhone()}.`);
}

/** Compare-and-swap: nothing else runs between the read and the write. */
export function storeList(book: object, previous: string | null): boolean {
  const now = loadList();
  if ((now === null ? null : held.safeParse(now).data?.revision) !== previous) return false;
  ask({ kind: 'save', text: JSON.stringify(book) });
  return true;
}

export function clearList(consent: { account: string; erase: string } | null): void {
  const now = consent && heldList();
  if (!consent || (now?.account === consent.account && now.erase === consent.erase)) removeList();
}

const accountReply = z.strictObject({ account: z.nullable(z.string().check(z.minLength(1))) });
export const inboxAccount = (): string | null => (port && ask({ kind: 'account' }, accountReply).account) || null;
/** An app from before folders answers with an error, which means no. */
export function inboxFolders(): boolean {
  try { return ask({ kind: 'folders' }, z.strictObject({ folders: z.boolean() })).folders; } catch { return false; }
}

/** Ends an open review from before `erase`, then deletes a list kept under an earlier one. Throws when it is still there. */
export function dropInboxBefore(erase: string): void {
  if (!port) return;
  ending?.reviewBefore(erase);
  const list = loadList(); // a damaged one names no erase, so any erase is later
  if (list !== null && eraseLater(erase, held.safeParse(list).data?.erase ?? '')) {
    ending?.erased();
    removeList();
  }
}

/** The connection closed. The list stays for the next open. */
export function closeInbox(): void { ending?.closed(); }
