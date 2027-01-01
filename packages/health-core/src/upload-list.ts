import { IMPORT_REVIEW_TEXT, NOT_SAVED_TEXT, type NotSavedReason, type OfferedValue, type UnsureReason } from './import-review';
import { UNDATED_PREVIOUS } from './lab-extraction';
import { cellLabel, isCellMetric, isLpaUnit, rangeMessage, recordLpaUnit, type CellUnit } from './cell-unit';
import { printedNote, shownValue, typedTextError, type ShownValue } from './cell-input';
import { DAY_NOT_HAPPENED } from './lab-series';
import { validDay } from './record-edits';
import type { FileLabValue, FileMeasurement, RoadmapFile } from './roadmap-file';
import { LPA_UNITS, type LpaUnit, type MetricType, type UnitSystem } from './units';
import { hasUnitChoice } from './units-display';
import { candidates, type Candidate, type RowFault } from './upload-candidates';
import type { TypedText } from './upload-choices';
import type { UploadState } from './upload-flow';
import { readFiles, reviewAt, type UploadReview } from './upload-review';
import { DAY_CONTROL_TEXT, longDate, REVIEW_CELL_TEXT, UPLOAD_TEXT } from './upload-text';
import { dayKey, heldSide, heldText, savesOn } from './upload-view';
import { finerSides, shownSide, type ConflictSide } from './conflict-text';

// An error blocks Save. A refused row is selected but left out while Save writes the rest.
export type ListStatus =
  | { kind: 'saves' }
  | { kind: 'check'; reasons: UnsureReason[] }
  | { kind: 'conflict'; replacing: boolean; reasons: UnsureReason[] }
  | { kind: 'alreadyInRecord' }
  | { kind: 'copy' }
  | { kind: 'sameDay' }
  | { kind: 'notSaved'; reason: NotSavedReason }
  | { kind: 'waits' }
  | { kind: 'cleared' }
  | { kind: 'refused' }
  | { kind: 'error' };

// The section key follows the printed day source. It stays fixed when the save day changes.
// A later reading with the same test label, file name and displayed day sets `again`.
export interface ListRow {
  key: string; fileId: string; ref: string; label: string; section: string;
  status: ListStatus; caption: string | null; saves: boolean;
  // Keep the tick, held text and number in every status. A cleared row can still show an error.
  ticked: boolean; typed: TypedText | null; shown: ShownValue; error: string | null; input: 'number' | 'none';
  // `replaces` is the held row ID. `held` is its display text. Send `saved` with typed commits in the input unit.
  replaces: string | null; replacing: boolean; held: string | null; saved: ConflictSide | null;
  attention: boolean; reasons: string[]; name: string; dayLine: string | null; again: boolean; replaceLabel: string | null; unit: RowUnit; printed: string | null;
}

// Parse typed text in `typeIn`, the unit on the label. Held text keeps its own unit and disables unit changes.
// For Lp(a), `current` is the display unit and `choices` lists available units.
export interface RowUnit { label: string; typeIn: CellUnit | null; toggle: CellUnit | null; choices: readonly LpaUnit[] | null; current: LpaUnit | null }

function rowUnit(at: OfferedValue, typed: TypedText | null, shown: ShownValue, unitOf: (metric: MetricType) => CellUnit): RowUnit {
  if (at.kind !== 'core' || !isCellMetric(at.value.metric)) return { label: shown.unit, typeIn: null, toggle: null, choices: null, current: null };
  const metric = at.value.metric;
  const reads = unitOf(metric);
  const typeIn = typed?.unit ?? reads;
  return {
    label: cellLabel(metric, typeIn), typeIn,
    toggle: !typed && metric !== 'lpa' && hasUnitChoice(metric) ? (reads === 'si' ? 'conventional' : 'si') : null,
    choices: !typed && metric === 'lpa' ? LPA_UNITS : null,
    current: metric !== 'lpa' ? null : isLpaUnit(reads) ? reads : recordLpaUnit(undefined, reads as UnitSystem),
  };
}

// `chosen` is the raw pick. `day` is the save day. The picker can show a date (YYYY-MM-DD) while the day waits.
// A previous column must come before the test day.
export type DayControl = { key: string; fileId: string; chosen: string | null; day: string | null; picker: string | null; pickerLine: string; label: string; hint: string | null; fileName: string; name: string } & (
  | { source: 'test' }
  | { source: 'previous'; month: string | null; before: string | null }
  | { source: 'column'; printed: string; printedLine: string });

// `attention` includes touched rows. The heading counts only rows needing checks.
// The group note explains unsure rows shown without a caption, reason or error.
export interface UploadList { rows: ListRow[]; days: DayControl[]; check: string | null; checkNote: string | null; showAll: string | null; hide: string }

const UNLIFTABLE: readonly NotSavedReason[] = ['unit', 'noUnit', 'urine', 'unreadable', 'futureDay', 'futureCoreDay'];
const actionable = (status: ListStatus) => status.kind !== 'alreadyInRecord' && !(status.kind === 'notSaved' && UNLIFTABLE.includes(status.reason));

const errorWords = (fault: RowFault | null, unitOf: (metric: MetricType) => CellUnit): string | null =>
  !fault ? null : fault.kind === 'typed' ? typedTextError(fault.text) : fault.kind === 'range' ? rangeMessage(fault.metric, unitOf(fault.metric), fault.fault) : fault.message;

function statusOf(c: Candidate, replacing: boolean): ListStatus {
  const { v } = c;
  if (c.blocks) return { kind: 'error' };
  if (c.refused) return { kind: 'refused' };
  if (!c.ticked) return { kind: 'cleared' };
  if (v.group === 'notSaved') return v.reason === 'sameDay' ? { kind: 'sameDay' } : { kind: 'notSaved', reason: v.reason };
  if (v.copy || ('duplicate' in v && v.duplicate)) return { kind: 'copy' };
  if (v.group === 'saved') return { kind: 'alreadyInRecord' };
  if (!v.sent || v.group === 'waiting') return { kind: 'waits' };
  if (v.group === 'unsure' && v.reasons.includes('conflict')) return { kind: 'conflict', replacing, reasons: v.reasons };
  return v.group === 'unsure' ? { kind: 'check', reasons: v.reasons } : { kind: 'saves' };
}

function captionOf(status: ListStatus, error: string | null): string | null {
  switch (status.kind) {
    case 'error': return error;
    case 'sameDay': case 'copy': return NOT_SAVED_TEXT.sameDay;
    case 'notSaved': return NOT_SAVED_TEXT[status.reason];
    case 'alreadyInRecord': return REVIEW_CELL_TEXT.alreadyInRecord;
    case 'waits': return UPLOAD_TEXT.chooseDay;
    case 'conflict': return status.replacing ? UPLOAD_TEXT.replaces : IMPORT_REVIEW_TEXT.conflictKept;
    default: return error;
  }
}

function pickerOf(chosen: string | null, day: string | null, now: string, asks: string | null, limits: string, printed: string | null = null) {
  const shown = (picker: string | null, hint: string | null) => ({ picker, pickerLine: picker ? longDate(picker) ?? picker : DAY_CONTROL_TEXT.noDay, hint });
  if (day) return shown(day, null);
  const calendar = validDay(chosen ?? printed, { now, latestDay: '9999-12-31' });
  const ahead = !!calendar && !validDay(calendar, { now });
  if (chosen === null) return ahead ? shown(calendar, DAY_NOT_HAPPENED) : shown(null, asks);
  return shown(calendar, ahead ? DAY_NOT_HAPPENED : limits);
}

const sourceOf = (printed: string | undefined): Parameters<typeof dayKey>[1] =>
  printed === undefined ? 'test' : printed === UNDATED_PREVIOUS ? 'previous' : `printed:${printed}`;

// Pass the same review to the list, view and save plan.
export function uploadList(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, unitOf: (metric: MetricType) => CellUnit): UploadList {
  const reads = new Map(readFiles(s).map((f) => [f.id, f.status]));
  // When present, `reviewed` limits saving indicators to rows promised when Save was pressed.
  const promised = s.phase === 'saving' && s.reviewed ? new Set(s.reviewed.map((v) => `${v.file}:${v.ref}`)) : null;
  const rowsById = new Map<string, FileMeasurement | FileLabValue>(review.held.size ? [...record.measurements, ...record.labValues].map((r) => [r.id, r]) : []);
  const days = new Map<string, DayControl>();
  const named = new Set<string>();
  let unworded = false;
  let checks = 0;
  const rows = candidates(review, s).map((c): ListRow => {
    const lab = reviewAt(review.labFiles, c.file);
    const choices = reads.get(c.fileId)!.choices;
    const printed = c.at.value.recordedAt;
    const section = dayKey(c.fileId, sourceOf(printed));
    if (!days.has(section)) {
      const day = lab.days[c.ref]?.slice(0, 10) ?? null;
      const control = (label: string, printedLine?: string) => ({ key: section, fileId: c.fileId, day, label, fileName: lab.name, name: [label, printedLine, lab.name].filter(Boolean).join(', ') });
      const before = lab.day?.slice(0, 10) ?? null;
      if (printed === undefined) days.set(section, { ...control(UPLOAD_TEXT.dayOfTest), source: 'test', chosen: choices.testDay, ...pickerOf(choices.testDay, day, now, UPLOAD_TEXT.undatedTitle, DAY_CONTROL_TEXT.pickDay(null, null), reads.get(c.fileId)!.extraction.reportDate ?? null) });
      else if (printed === UNDATED_PREVIOUS) {
        const limits = DAY_CONTROL_TEXT.pickDay(lab.previousMonth, before);
        days.set(section, { ...control(DAY_CONTROL_TEXT.previous), source: 'previous', chosen: choices.previousDay, month: lab.previousMonth, before, ...pickerOf(choices.previousDay, day, now, limits, limits) });
      } else if (validDay(printed, { now })) {
        const printedLine = longDate(printed) ?? printed;
        const chosen = choices.columnDays?.[printed] ?? null;
        days.set(section, { ...control(DAY_CONTROL_TEXT.previous, printedLine), source: 'column', printed, chosen, printedLine, ...pickerOf(chosen, day, now, null, DAY_CONTROL_TEXT.pickDay(null, before)) });
      }
    }
    const replacing = !c.v.copy && lab.replacing.includes(c.ref);
    const status = statusOf(c, replacing);
    const plain = shownValue(c.at, c.edit, c.at.kind === 'core' && isCellMetric(c.at.value.metric) ? unitOf(c.at.value.metric) : 'si', choices.editUnits?.[c.ref]);
    const error = errorWords(c.fault, unitOf);
    const replaces = c.v.copy ? null : review.held.get(`${c.file}:${c.ref}`) ?? null;
    const saved = heldSide(replaces ? rowsById.get(replaces) : undefined, record, (m) => c.typed?.unit ?? unitOf(m));
    const finer = c.typed ? null : finerSides(shownSide(plain, c.at, c.edit), saved);
    const shown = finer ? { ...plain, text: finer.text, number: finer.number } : plain;
    const on = days.has(section) ? savesOn(lab.days[c.ref], lab.day, now) : null;
    const dayLine = on && (longDate(on) ?? on);
    const from = [lab.name, dayLine].filter(Boolean).join(', ');
    const again = named.has(`${c.v.label}\n${from}`);
    named.add(`${c.v.label}\n${from}`);
    const touched = choices.ticks[c.ref] !== undefined || c.edit !== undefined || c.typed !== null || choices.replace[c.ref] !== undefined;
    const reasons = [c.at.value.question, c.at.kind === 'core' && c.at.value.unitGuessed ? REVIEW_CELL_TEXT.checkUnit : null].filter((w): w is string => !!w);
    const check = (c.v.group === 'unsure' && c.v.reasons.length > 0) || (reasons.length > 0 && actionable(status)) || error !== null;
    if (check) checks++;
    const row: ListRow = {
      key: `${c.fileId}:${c.ref}`, fileId: c.fileId, ref: c.ref, label: c.v.label, section, status, caption: captionOf(status, error),
      saves: c.v.sent && c.v.writes && (!promised || promised.has(`${c.fileId}:${c.ref}`)),
      ticked: c.ticked, typed: c.typed, input: c.at.kind === 'core' && !isCellMetric(c.at.value.metric) ? 'none' : 'number',
      shown, error,
      replaces, replacing, saved, held: finer?.saved ?? heldText(replaces ? rowsById.get(replaces) : undefined, record, unitOf),
      attention: check || touched, reasons,
      name: REVIEW_CELL_TEXT.rowName(c.v.label, from, again), dayLine: dayLine || null, again,
      replaceLabel: replaces && dayLine ? REVIEW_CELL_TEXT.replaceLabel(c.v.label, dayLine) : null,
      unit: rowUnit(c.at, c.typed, shown, unitOf),
      printed: c.at.kind === 'core' ? printedNote(c.at.value, isCellMetric(c.at.value.metric) ? unitOf(c.at.value.metric) : 'si') : null,
    };
    if (row.attention && c.v.group === 'unsure' && !row.caption && !row.reasons.length && !row.error) unworded = true;
    return row;
  });
  const loud = rows.filter((r) => r.attention).length;
  const quiet = rows.length - loud;
  return { rows, days: [...days.values()], check: checks ? IMPORT_REVIEW_TEXT.checkTitle(checks) : null,
    checkNote: unworded ? IMPORT_REVIEW_TEXT.checkFooter : null, showAll: quiet ? IMPORT_REVIEW_TEXT.showAll(quiet) : null, hide: IMPORT_REVIEW_TEXT.hide };
}
