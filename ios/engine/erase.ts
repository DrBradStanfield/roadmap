// Read the record first so an unreadable one changes nothing.
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { isObject, RecordShapeError } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { eraseChatText, settle } from './app-doors';
import { readRecord, Refusal, TOO_NEW_RECORD } from './my-data';
import { failureOf } from './failure';
import { checkArgs } from './contract';

export interface PhoneErase {
  /** The erased record for Swift to write over the phone's file. */
  record: string;
  /** False if chat history could not be read. Swift then removes the file. */
  chatErased: boolean;
  /** Tombstoned chat history, or null when there is nothing to write. */
  chatHistory: string | null;
}

type Read =
  | { kind: 'read'; stored: RoadmapFile }
  | { kind: 'failed'; error: unknown; schemaVersion?: unknown };
type Decision =
  | { kind: 'erase'; stored: RoadmapFile }
  | { kind: 'confirmLocal'; error: unknown }
  | { kind: 'blocked'; error: unknown };

// Only an invalid record allows separate confirmation to remove those same bytes.
// Swift must bind confirmation to the file on disk. A newer app's record stays blocked.
export function decide(event: Read): Decision {
  if (event.kind === 'read') return { kind: 'erase', stored: event.stored };
  const { error, schemaVersion } = event;
  if (error instanceof RecordShapeError && typeof schemaVersion === 'number' && schemaVersion > CURRENT_SCHEMA_VERSION) {
    return { kind: 'blocked', error: new Refusal('record-too-new', TOO_NEW_RECORD) };
  }
  return failureOf(error).reason === 'invalid-record' ? { kind: 'confirmLocal', error } : { kind: 'blocked', error };
}

function readForErase(text: string, now: string, deviceId: string): Read {
  try {
    return { kind: 'read', stored: readRecord(text, now, deviceId) };
  } catch (error) {
    // The row check can run before migration sees the version.
    if (error instanceof RecordShapeError) {
      const raw: unknown = JSON.parse(text);
      return { kind: 'failed', error, schemaVersion: isObject(raw) ? raw.schemaVersion : undefined };
    }
    return { kind: 'failed', error };
  }
}

export async function eraseOnPhone(recordText: string, historyText: string | null, nowIso: string, deviceId: string): Promise<PhoneErase> {
  const ctx = { deviceId, now: nowIso };
  const decision = decide(readForErase(recordText, nowIso, deviceId));
  if (decision.kind !== 'erase') throw decision.error;
  const { stored } = decision;
  let chatErased = false;
  let chatHistory: string | null = null;
  try {
    chatHistory = await eraseChatText(historyText, nowIso, deviceId);
    chatErased = true;
  } catch {
    /* An unreadable chat file must never block the record erase. */
  }
  const record = JSON.stringify(buildErasedFile({ stored, own: stored, device: null, ctx }));
  return { record, chatErased, chatHistory };
}

/** Read the result with `settledJson`. */
export function erasePhoneJson(recordText: string, historyText: string | null, nowIso: string, deviceId: string): string {
  checkArgs('erasePhoneJson', arguments);
  return settle(eraseOnPhone(recordText, historyText, nowIso, deviceId));
}
