// Swift draws and writes the accepted record atomically. An unchanged answer
// keeps the original bytes so Swift can skip both the write and its marker.
import { checkArgs } from './contract';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { guardedEdit, refuse, type EditTarget, type Shown } from './guarded-edit';
import { parseEdit, readRecord, refused } from './my-data';
import { unitsOf } from '../../packages/health-core/src/record-display-units';

export function editPhoneRecord(recordJson: string, editJson: string, nowIso: string, deviceId: string,
  choicesJson?: string, shown?: Pick<Shown, 'units' | 'lpaUnit'> & { epoch: number }) {
  const read = parseEdit(editJson);
  if (!read.ok) refused(read);
  const file = readRecord(recordJson, nowIso, deviceId);
  const outcome = guardedEdit(phoneTarget(file, recordJson, shown?.epoch), read.edit,
    { units: shown?.units ?? unitsOf(file), lpaUnit: shown?.lpaUnit, choicesJson }, nowIso);
  if (!outcome.ok) refused(outcome);
  return JSON.stringify(outcome);
}

export function phoneTarget(file: RoadmapFile, recordJson: string, epoch?: number): EditTarget {
  // Older callers supply no screen. Keep their migrated record even on a no-op.
  let accepted = file;
  return {
    file,
    stale: () => epoch !== undefined && epoch !== (file.meta.eraseEpoch ?? 0)
      ? refuse('erased', 'Your record changed while this was open, so this was not saved. Close this and enter the value again.')
      : null,
    commit(next) {
      accepted = next;
      return null;
    },
    answer: () => ({ record: epoch !== undefined && accepted === file ? recordJson : JSON.stringify(accepted) }),
    unitsChanged: 'while this was open',
  };
}

/** One edit, as JSON: `{ ok: true, record }` with the new record as text (and the
 *  outcome's other fields, such as a Health Records batch's counts). A refusal is thrown. */
export function applyEditJson(recordJson: string, editJson: string, nowIso: string, deviceId: string, unitsJson?: string): string {
  checkArgs('applyEditJson', arguments);
  return editPhoneRecord(recordJson, editJson, nowIso, deviceId, unitsJson);
}
