// "Delete all my data" while the record is the phone's own file (US-25 AC16,
// US-11). The erase is health-core's buildErasedFile, the rule the web's
// RecordSession.erase writes with; the chat history's is ChatSession.eraseAll.
// The order is the web's (RecordSession.deleteAllData): read the record first,
// so an unreadable one changes nothing; then the chat tombstones, best effort;
// then the record erase. Swift writes both files. A cloud erase is cloud.ts.
import { buildErasedFile } from '../../packages/health-core/src/erase';
import { isObject, RecordShapeError } from '../../packages/health-core/src/migrate';
import { CURRENT_SCHEMA_VERSION, type RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { eraseChatText, settle } from './app-doors';
import { readRecord, Refusal, TOO_NEW_RECORD } from './my-data';
import { failureOf } from './failure';
import { checkArgs } from './contract';

export interface PhoneErase {
  /** The erased record, as text, for Swift to write over the phone's file. */
  record: string;
  /** False when the chat history could not be read; Swift then removes the file (US-52 AC26). */
  chatErased: boolean;
  /** The tombstoned chat history to write; null when there is nothing to write. */
  chatHistory: string | null;
}

type Read =
  | { kind: 'read'; stored: RoadmapFile }
  | { kind: 'failed'; error: unknown; schemaVersion?: unknown };
type Decision =
  | { kind: 'erase'; stored: RoadmapFile }
  | { kind: 'confirmLocal'; error: unknown }
  | { kind: 'blocked'; error: unknown };

// What one read of the phone's file lets "Delete all my data" do (US-25 AC68). A record
// it reads is erased. One it cannot interpret (not JSON, not a record, rows of a shape
// this version refuses) fails invalid-record: Swift may then ask, separately, to remove
// those same bytes from the phone (confirmLocal). A newer app's record keeps its own
// refusal, even when the row check fails before migration sees the version (US-11 AC9),
// and any other failure blocks. The door throws the decision's error either way and
// prepares no writes: only Swift can bind the confirmation to the file on disk.
export function transition(state: { kind: 'reading' } | Decision, event: Read): Decision {
  if (state.kind !== 'reading') return state;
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
    // The row check can run before migration sees the version (US-11 AC9).
    if (error instanceof RecordShapeError) {
      const raw: unknown = JSON.parse(text);
      return { kind: 'failed', error, schemaVersion: isObject(raw) ? raw.schemaVersion : undefined };
    }
    return { kind: 'failed', error };
  }
}

export async function eraseOnPhone(recordText: string, historyText: string | null, nowIso: string, deviceId: string): Promise<PhoneErase> {
  const ctx = { deviceId, now: nowIso };
  const decision = transition({ kind: 'reading' }, readForErase(recordText, nowIso, deviceId));
  if (decision.kind !== 'erase') throw decision.error;
  const { stored } = decision;
  let chatErased = false;
  let chatHistory: string | null = null;
  try {
    chatHistory = await eraseChatText(historyText, nowIso, deviceId);
    chatErased = true;
  } catch {
    /* best effort, as on the web: an unreadable chat file never traps the record */
  }
  const record = JSON.stringify(buildErasedFile({ stored, own: stored, device: null, ctx }));
  return { record, chatErased, chatHistory };
}

/** The door Swift calls: settles to the PhoneErase (read it with `settledJson`). */
export function erasePhoneJson(recordText: string, historyText: string | null, nowIso: string, deviceId: string): string {
  checkArgs('erasePhoneJson', arguments);
  return settle(eraseOnPhone(recordText, historyText, nowIso, deviceId));
}
