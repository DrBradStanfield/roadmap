import { chatContextOf } from '../../packages/health-core/src/chat-payload';
import { ChatSession } from '../../packages/health-core/src/chat-session';
import { fileScreeningRows } from '../../packages/health-core/src/file-inputs';
import { rawDose, type ApiMedication } from '../../packages/health-core/src/mappings';
import { derivePlanInputs } from '../../packages/health-core/src/plan-inputs';
import { currentValueRows } from '../../packages/health-core/src/blood-tests';
import type { RecordHost } from '../../packages/health-core/src/record-host';
import { readView } from './my-data';
import { checkArgs } from './contract';
import { failureOf } from './failure';

export function chatContextJson(recordJson: string, nowIso: string, deviceId: string): string {
  checkArgs('chatContextJson', arguments);
  const file = readView(recordJson, nowIso, deviceId);
  const { inputs, unitSystem } = derivePlanInputs(file, rawDose);
  const dated = currentValueRows(file);
  // Installed apps strip keys they do not know. labEgfrOutdated already closes the same advice.
  const { highPotassium: _sent, ...context } = chatContextOf(inputs, unitSystem, file.medications as unknown as ApiMedication[], fileScreeningRows(file.screenings, file.screeningHistory), dated);
  return JSON.stringify(context);
}

// Swift reads and saves the file. Keep the device path in memory so it settles before Swift asks.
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
    clearOffFileData: () => {},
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

export function settle(work: Promise<unknown>, beside: () => object = () => ({})): string {
  settled = null;
  work.then(
    (value) => { settled = JSON.stringify({ ok: true, value, ...beside() }); },
    (error: unknown) => { settled = JSON.stringify(failureOf(error)); },
  );
  return '';
}

/**
 * JavaScriptCore drains microtasks before returning to Swift, so in-memory doors settle in time.
 * Read once immediately after each `settle` door so a later throw cannot reuse the answer.
 */
export function settledJson(): string {
  checkArgs('settledJson', arguments);
  const answer = settled ?? JSON.stringify({ kind: 'failed', ok: false, reason: 'engine-error', message: 'pending' });
  settled = null;
  return answer;
}

export function chatListJson(historyText: string | null, nowIso: string, deviceId: string): string {
  checkArgs('chatListJson', arguments);
  const { host } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.listConversations()));
}

export function chatMessagesJson(historyText: string | null, conversationId: string, nowIso: string, deviceId: string): string {
  checkArgs('chatMessagesJson', arguments);
  const { host } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.getMessages(conversationId)));
}

export function chatRecordExchangeJson(historyText: string | null, exchangeJson: string, nowIso: string, deviceId: string): string {
  checkArgs('chatRecordExchangeJson', arguments);
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  const exchange = JSON.parse(exchangeJson) as Parameters<ChatSession['recordExchange']>[0];
  // `saved` beside value means the in-memory file holds the reply.
  let saved = false;
  return settle(ChatSession.open(host).then((s) => s.recordExchange(exchange)).then((changes) => {
    saved = changes !== 'closed' && changes.some((change) => change.state === 'saved');
    return JSON.stringify(written());
  }), () => ({ saved }));
}

// Save the returned file with the conversation's tombstone.
export function chatDeleteJson(historyText: string | null, conversationId: string, nowIso: string, deviceId: string): string {
  checkArgs('chatDeleteJson', arguments);
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  return settle(ChatSession.open(host).then((s) => s.deleteConversation(conversationId)).then(() => JSON.stringify(written())));
}

// Keep the tombstones for every conversation. Null means no file. An unreadable file rejects.
export async function eraseChatText(historyText: string | null, nowIso: string, deviceId: string): Promise<string | null> {
  const { host, written } = memoryHost(historyText, nowIso, deviceId);
  await (await ChatSession.open(host)).eraseAll();
  const body = written();
  return body == null ? null : JSON.stringify(body);
}
