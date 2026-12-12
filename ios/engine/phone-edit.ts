// Swift draws and writes the accepted record atomically. An unchanged answer
// keeps the original bytes so Swift can skip both the write and its marker.
import { guardedEdit, refuse, type Shown } from './guarded-edit';
import { parseEdit, readRecord, refused } from './my-data';
import { unitsOf } from './unit-choices';

export function editPhoneRecord(recordJson: string, editJson: string, nowIso: string, deviceId: string,
  choicesJson?: string, shown?: Pick<Shown, 'units' | 'lpaUnit'> & { epoch: number }) {
  const read = parseEdit(editJson);
  if (!read.ok) refused(read);
  const file = readRecord(recordJson, nowIso, deviceId);
  // Older callers supply no screen. Keep their migrated record even on a no-op.
  let accepted = file;
  const outcome = guardedEdit({
    file,
    stale: () => shown && shown.epoch !== (file.meta.eraseEpoch ?? 0)
      ? refuse('erased', 'Your record changed while this was open, so this was not saved. Close this and enter the value again.')
      : null,
    commit(next) {
      accepted = next;
      return null;
    },
    answer: () => ({ record: shown && accepted === file ? recordJson : JSON.stringify(accepted) }),
    unitsChanged: 'while this was open',
  }, read.edit, { units: shown?.units ?? unitsOf(file), lpaUnit: shown?.lpaUnit, choicesJson }, nowIso);
  if (!outcome.ok) refused(outcome);
  return JSON.stringify(outcome);
}
