// The engine doors for the iPhone app's chat (US-52), JSON in
// and out like entry.ts's. Each is health-core's own function: the chat
// context the web widget sends (chatContextOf) and the chat history file
// (ChatSession, over an in-memory device host the app's file fills).
import { chatContextOf } from '../../packages/health-core/src/chat-payload';
import { ChatSession } from '../../packages/health-core/src/chat-session';
import { fileScreeningRows } from '../../packages/health-core/src/file-inputs';
import type { ApiMedication } from '../../packages/health-core/src/mappings';
import { derivePlanInputs } from '../../packages/health-core/src/plan-inputs';
import { currentValueRows } from '../../packages/health-core/src/blood-tests';
import type { RecordHost } from '../../packages/health-core/src/record-host';
import { readView } from './my-data';
import { checkArgs } from './contract';
import { failureOf } from './failure';

/** What the chat sends with a question (US-52 AC5): the widget's payload, built from the record. */
export function chatContextJson(recordJson: string, nowIso: string, deviceId: string): string {
  checkArgs('chatContextJson', arguments);
  const file = readView(recordJson, nowIso, deviceId);
  const { inputs, unitSystem } = derivePlanInputs(file);
  // The vitals and the core blood-test rows, as the plan reads them (US-66 AC7).
  const dated = currentValueRows(file);
  return JSON.stringify(chatContextOf(inputs, unitSystem, file.medications as unknown as ApiMedication[], fileScreeningRows(file.screenings), dated));
}

// --- Chat history (chat-history.json), through ChatSession -----------------

/**
 * A device-tier host whose store is one in-memory file: the text Swift read
 * from disk goes in, and what the session writes comes out for Swift to save.
 * The session's device path does no I/O of its own, so its promises settle
 * as soon as the engine call returns (see `settledJson`).
 */
function memoryHost(historyText: string | null, nowIso: string, deviceId: string) {
  let body: unknown = historyText ? JSON.parse(historyText) : null;
  let version: string | null = body ? '1' : null;
  const unused = () => { throw new Error('not used on the device tier'); };
  const host = {
    tier: 'device',
    sync: {
      readSync: () => ({ body, version }),
      writeSync: (_name: string, next: object) => { body = next; version = String(Number(version ?? 0) + 1); return { version }; },
      revision: () => version,
    },
    clearNamedFiles: () => {},
    eraseFence: () => null,
    store: { read: unused, write: unused },
    clearOffFileData: () => {}, clearedErase: () => null, noteCleared: () => {}, // chat only: no off-file data
    deviceId: () => deviceId,
    clock: { now: () => Date.parse(nowIso) },
    timers: { set: unused, clear: () => {} },
    remoteChanged: () => {},
    failureCause: () => 'other',
    report: () => {},
  } as unknown as RecordHost;
  return { host, written: () => body };
}

let settled: string | null = null;

/** Runs an async door; its answer is read with `settledJson` after the call returns. */
export function settle(work: Promise<unknown>, beside: () => object = () => ({})): string {
  settled = null;
  work.then(
    (value) => { settled = JSON.stringify({ ok: true, value, ...beside() }); },
    (error: unknown) => { settled = JSON.stringify(failureOf(error)); },
  );
  return '';
}

/**
 * The last async door's answer as the envelope (US-25 AC51, I-10): `{ ok: true, value }`, or
 * its failure (a Refusal refused, in its words for the person; anything else failed).
 * JavaScriptCore runs pending promise work before an API call returns, so it
 * is ready by the time Swift asks; failed `pending` means it was not. Read once: the slot empties,
 * so a later door that throws before it reaches `settle` never hands back this answer (Swift reads
 * each settle door's answer right after its call).
 */
export function settledJson(): string {
  checkArgs('settledJson', arguments);
  const answer = settled ?? JSON.stringify({ kind: 'failed', ok: false, reason: 'engine-error', message: 'pending' });
  settled = null;
  return answer;
}

/** The live conversations, newest first. Settles to the summaries. */
export function chatListJson(historyText: string | null, nowIso: string, deviceId: string): string {
  checkArgs('chatListJson', arguments);
  const { host } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.listConversations()));
}

/** One conversation's messages, question before answer (health-core's merge order). Settles to the messages. */
export function chatMessagesJson(historyText: string | null, conversationId: string, nowIso: string, deviceId: string): string {
  checkArgs('chatMessagesJson', arguments);
  const { host } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.getMessages(conversationId)));
}

/** Records one question and answer (the web's rule: title, cap, tombstones). Settles to the new file's text. */
export function chatRecordExchangeJson(historyText: string | null, exchangeJson: string, nowIso: string, deviceId: string): string {
  checkArgs('chatRecordExchangeJson', arguments);
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  const exchange = JSON.parse(exchangeJson) as Parameters<ChatSession['recordExchange']>[0];
  // `saved`, an optional field beside value (bridge-optional.json): whether the file holds the reply (US-15 AC86, AC108).
  let saved = false;
  return settle(ChatSession.open(host).then((s) => s.recordExchange(exchange)).then((changes) => {
    saved = changes !== 'closed' && changes.some((change) => change.state === 'saved');
    return JSON.stringify(written());
  }), () => ({ saved }));
}

/** Deletes a conversation (a tombstone, as on the web). Settles to the new file's text. */
export function chatDeleteJson(historyText: string | null, conversationId: string, nowIso: string, deviceId: string): string {
  checkArgs('chatDeleteJson', arguments);
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.deleteConversation(conversationId)).then(() => JSON.stringify(written())));
}

/**
 * Tombstones every conversation for "delete all my data" (US-11 AC2): the
 * web's ChatSession.eraseAll. Resolves to the new file's text, or null when
 * there is no file. Rejects when the file cannot be read.
 */
export async function eraseChatText(historyText: string | null, nowIso: string, deviceId: string): Promise<string | null> {
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  await (await ChatSession.open(host)).eraseAll();
  const body = written();
  return body == null ? null : JSON.stringify(body);
}
