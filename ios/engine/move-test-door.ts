// US-04 AC10. Reads describe the record on screen. A write uses the current
// phone file supplied by the store, or the open session regardless of request.record.
import * as z from '../../packages/health-core/src/zod';
import { isActive } from '../../packages/health-core/src/blood-tests';
import { needsLpaCheck } from '../../packages/health-core/src/lpa-check';
import { isCalendarDay } from '../../packages/health-core/src/measurement-history';
import { MOVE_CHANGED, MOVE_TITLE, coreOf, moveRefusal, moveTestView, refusalText } from '../../packages/health-core/src/move-test-view';
import { moveBloodTest, planBloodTestMove, type MoveRejection } from '../../packages/health-core/src/record-edits';
import { dayOf } from '../../packages/health-core/src/record-time';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { LPA_UNITS } from '../../packages/health-core/src/units';
import { cloudTarget } from './cloud';
import type { MoveTestAnswer } from './contract-move-test';
import { commitEdit, editGuard } from './guarded-edit';
import { readRecord, refused } from './my-data';
import { phoneTarget } from './phone-edit';
import { cellUnitFor, readUnitChoices, unitsOf } from './unit-choices';

const text = z.string();
const context = {
  record: text, deviceId: text, now: z.iso.datetime({ offset: true }), choicesJson: text,
  units: z.enum(['si', 'conventional']), lpaUnit: z.enum(LPA_UNITS), keptIds: z.array(text),
};
const days = { from: text, to: text };
const requestSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('eligible'), ...context }),
  z.strictObject({ kind: z.literal('preview'), ...context, ...days }),
  z.strictObject({
    kind: z.literal('move'), ...context, ...days, expectedIds: z.array(text),
    keep: z.record(text, z.enum(['held', 'moving'])), target: z.enum(['phone', 'cloud']),
    erase: text, epoch: z.int(),
  }),
]);

// The phone has neither the browser's old unit toggle nor its local answers.
// Never let a supplied kept ID waive the check for a whole source day.
function excludedDays(file: RoadmapFile) {
  const days = new Set<string>();
  if (unitsOf(file) === 'conventional') {
    for (const row of file.labValues) {
      if (coreOf(row) === 'lpa' && needsLpaCheck(row)) days.add(dayOf(row.recordedAt));
    }
  }
  return days;
}

const changed = { kind: 'changed', message: MOVE_CHANGED } as const;

function rejection(result: MoveRejection): MoveTestAnswer {
  return moveRefusal(result).status === 'changed' ? changed
    : { kind: 'invalid', reason: result.reason, message: refusalText(result) };
}

function blocked(excluded: Set<string>, { from, to }: { from: string; to: string }): MoveTestAnswer | null {
  if (excluded.has(from)) return changed;
  if (!isCalendarDay(from) || !isCalendarDay(to)) {
    return rejection({ ok: false, reason: 'invalid-date', message: '' });
  }
  return null;
}

export function moveTestAnswer(request: string): MoveTestAnswer {
  const r = requestSchema.parse(JSON.parse(request));
  if (r.kind === 'move') {
    const target = r.target === 'cloud' ? cloudTarget(r.erase, r.now)
      : phoneTarget(readRecord(r.record, r.now, r.deviceId), r.record, r.epoch);
    const failure = editGuard(target, r, 'move');
    if (failure) refused(failure);
    const stop = blocked(excludedDays(target.file), r);
    if (stop) return stop;
    const result = moveBloodTest(target.file, r);
    if (!result.ok) return rejection(result);
    const saved = commitEdit(target, result.file);
    if (!saved.ok) refused(saved);
    const { ok: _ok, ...answer } = saved;
    return { kind: 'saved', ...answer };
  }

  const file = readRecord(r.record, r.now, r.deviceId);
  const excluded = excludedDays(file);
  if (r.kind === 'eligible') {
    const rows = file.labValues.filter(row => isActive(row) && !excluded.has(dayOf(row.recordedAt)));
    return { kind: 'eligible', rowIds: rows.map(row => row.id), title: MOVE_TITLE };
  }
  const stop = blocked(excluded, r);
  if (stop) return stop;
  const plan = planBloodTestMove(file, r.from, r.to, r);
  if (!('rows' in plan)) return rejection(plan);
  const choices = readUnitChoices(r.choicesJson);
  return { kind: 'preview', ...moveTestView(plan, { from: r.from, unitOf: metric => cellUnitFor(file, metric, choices) }) };
}
