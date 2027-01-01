// For phone writes, the store must supply the current file in request.record.
// Cloud writes use the open session regardless of request.record.
import * as z from '../../packages/health-core/src/zod';
import { bloodTestSearch, heldBloodTests } from '../../packages/health-core/src/blood-test-search';
import { otherUnitOffer } from '../../packages/health-core/src/cell-input';
import { isCellMetric, unitFits, type CellUnit } from '../../packages/health-core/src/cell-unit';
import { RECORD_CHANGED_SINCE_ASKED } from '../../packages/health-core/src/erase';
import { labSearch } from '../../packages/health-core/src/lab-extraction';
import { KEEP_VALUE, REMOVE_ACTION, REMOVE_BODY, REMOVE_TITLE, REMOVE_VALUE } from '../../packages/health-core/src/move-test-view';
import type { MedicineRow } from '../../packages/health-core/src/record-medicine-rows';
import { medicineSheetSave } from '../../packages/health-core/src/record-medicine-sheet';
import { removeValues } from '../../packages/health-core/src/record-remove';
import { copyHolds } from '../../packages/health-core/src/record-session-mirror';
import { cloudTarget } from './cloud';
import { checkArgs } from './contract';
import { BLOOD_TEST_SEARCH_ASK } from './contract-lab-search';
import { MEDICINE_SHEET_ASK } from './contract-medicine-sheet';
import type { OTHER_UNIT, REMOVE_VALUE_ANSWER } from './contract-value-doors';
import { commitEdit } from './guarded-edit';
import { readRecord, readView, refused } from './my-data';
import { labPage, metricHistory } from './my-data-forms';
import { phoneTarget } from './phone-edit';
import { readUnitChoices } from './unit-choices';

/** Minutes between the app's checks for a newer engine (US-25 AC93). The app holds it between 5 and 360. */
export const updateCheckMinutes = 5;

const text = z.string();
const context = { record: text, deviceId: text, now: z.iso.datetime({ offset: true }) };
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('offer'), ...context, choicesJson: text, metric: text, series: z.optional(text), dates: z.record(text, text),
  }),
  z.strictObject({
    kind: z.literal('remove'), ...context, ids: z.array(text), target: z.enum(['phone', 'cloud']), erase: text, epoch: z.int(),
  }),
]);
type Request = z.infer<typeof requestSchema>;
type Answer = z.infer<typeof REMOVE_VALUE_ANSWER>;

function offer(r: Extract<Request, { kind: 'offer' }>): Answer {
  const file = readView(r.record, r.now, r.deviceId);
  const history = r.series === 'lab' ? labPage(file, r.metric).history
    : r.series === undefined ? metricHistory(file, r.metric, r.now, readUnitChoices(r.choicesJson)) : null;
  const values = (history?.rows ?? []).flatMap((row) => {
    const date = r.dates[row.day];
    if (row.status !== 'active' || !date) return [];
    const value = [row.value, row.unit ?? history!.unit].filter(Boolean).join(' ');
    return [{ rowId: row.id, ids: row.pairIds ?? [row.id], body: REMOVE_BODY(history!.label, value, date) }];
  });
  return {
    kind: 'offer', values, action: REMOVE_ACTION, title: REMOVE_TITLE, remove: REMOVE_VALUE, keep: KEEP_VALUE, changed: RECORD_CHANGED_SINCE_ASKED,
  };
}

function remove(r: Extract<Request, { kind: 'remove' }>): Answer {
  const target = r.target === 'cloud' ? cloudTarget(r.erase, r.now)
    : phoneTarget(readRecord(r.record, r.now, r.deviceId), r.record, r.epoch);
  const result = target.stale() ? null : removeValues(target.file, r.ids, r.now);
  if (!result?.ok) return { kind: 'changed', message: RECORD_CHANGED_SINCE_ASKED };
  const saved = commitEdit(target, result.file);
  if (!saved.ok) refused(saved);
  const { ok: _ok, ...answer } = saved;
  return { kind: 'saved', ...answer };
}

export function removeValueJson(request: string): string {
  checkArgs('removeValueJson', arguments);
  const r = requestSchema.parse(JSON.parse(request));
  return JSON.stringify(r.kind === 'offer' ? offer(r) : remove(r));
}

export function otherUnitJson(metric: string, typed: string, unit: string): string {
  checkArgs('otherUnitJson', arguments);
  const answer: z.infer<typeof OTHER_UNIT> = isCellMetric(metric) && unitFits(metric, unit as CellUnit)
    ? otherUnitOffer(metric, typed, unit as CellUnit) : null;
  return JSON.stringify(answer);
}

/** What the medicine sheet does on Save, as JSON {kind, answer?} (health-core medicineSheetSave, US-79 AC29a).
 *  Optional, like labSearchJson. */
export function medicineSheetSaveJson(ask: string): string {
  checkArgs('medicineSheetSaveJson', arguments);
  const { row, held: { status, drug = null, dose = null } } = MEDICINE_SHEET_ASK.parse(JSON.parse(ask));
  const opened = { ...row, status: row.status ?? null, drug: row.drug ?? null, dose: row.dose ?? null, doseUnit: row.doseUnit ?? undefined };
  return JSON.stringify(medicineSheetSave(opened as MedicineRow, { status, drug, dose }));
}

/** What Add blood test lists, as JSON (health-core bloodTestSearch, US-83 AC5). Optional, like labSearchJson. */
export function bloodTestSearchJson(ask: string): string {
  checkArgs('bloodTestSearchJson', arguments);
  const { search, held, offersPsa } = BLOOD_TEST_SEARCH_ASK.parse(JSON.parse(ask));
  return JSON.stringify(bloodTestSearch(search, heldBloodTests(held, offersPsa), labSearch(search)));
}

export function phoneHoldsJson(phoneJson: string, shownJson: string, nowIso: string, deviceId: string): string {
  checkArgs('phoneHoldsJson', arguments);
  const phone = readRecord(phoneJson, nowIso, deviceId);
  const shown = readRecord(shownJson, nowIso, deviceId);
  return JSON.stringify(copyHolds(phone, shown, { now: nowIso, deviceId }));
}
