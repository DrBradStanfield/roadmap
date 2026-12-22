// Never derive the expected result from uploadList.
import { commaQuestion } from './parseNumber';
import { cellRange, rangeMessage, type CellUnit } from './cell-unit';
import { ENTER_A_NUMBER, NUMERIC_SYNTAX_GUIDANCE, typedCommit } from './cell-input';
import { IMPORT_REVIEW_TEXT, offeredValues, type ClassifiedValue, type OfferedValue } from './import-review';
import { UNDATED_PREVIOUS } from './lab-extraction';
import { validDay } from './record-edits';
import { rangeFault, UNIT_DEFS, type MetricType } from './units';
import { choose, type ChoiceChange, type TypedText } from './upload-choices';
import { uploadFileName, type UploadState } from './upload-flow';
import type { UploadList } from './upload-list';
import type { UploadReview } from './upload-review';
import { DAY_CONTROL_TEXT, longDate, REVIEW_CELL_TEXT } from './upload-text';
import type { UploadView } from './upload-view';

type Fail = (prop: string, msg: string) => never;
// What the person entered, keyed by fileId:ref, from their own events alone.
export type PersonInputs = ReadonlyMap<string, { typed: TypedText | null; edit: number | undefined; editUnit?: CellUnit }>;
const known = (metric: string): metric is MetricType => Object.prototype.hasOwnProperty.call(UNIT_DEFS, metric);
type Read = Extract<Extract<UploadState, { files: unknown }>['files'][number]['status'], { s: 'read' }>;

const labReads = (s: UploadState, review: UploadReview) => review.labFiles.map((lf, i) => {
  const f = ('files' in s ? s.files : []).find((x) => x.id === lf.fileId)!;
  return { lf, i, st: f.status as Read };
});

const sectionOf = (fileId: string, printed: string | undefined) =>
  `${fileId}|${printed === undefined ? 'test' : printed === UNDATED_PREVIOUS ? 'previous' : `printed:${printed}`}`;

export function checkExistence(s: UploadState, review: UploadReview, list: UploadList, fail: Fail) {
  const want = labReads(s, review).flatMap(({ lf, st }) => offeredValues(st.extraction).map(({ ref, value }) => `${lf.fileId}:${ref} ${sectionOf(lf.fileId, value.recordedAt)}`));
  const got = list.rows.map((r) => `${r.key} ${r.section}`);
  if (JSON.stringify(got) !== JSON.stringify(want)) fail('L1', `rows ${JSON.stringify(got)}, offered ${JSON.stringify(want)}`);
}

export function checkInputs(s: UploadState, review: UploadReview, list: UploadList, inputs: PersonInputs, fail: Fail) {
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  for (const { lf, st } of labReads(s, review)) {
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${lf.fileId}:${at.ref}`);
      if (!row) continue;
      const ticked = st.choices.ticks[at.ref] ?? true;
      const entered = inputs.get(`${lf.fileId}:${at.ref}`);
      const typed = entered?.typed ?? null;
      const current = entered?.edit ?? (at.kind === 'core' ? at.value.valueSI : at.value.value);
      if (row.ticked !== ticked || JSON.stringify(row.typed) !== JSON.stringify(typed) || row.shown.current !== current) {
        fail('L2', `${row.key} shows ticked ${row.ticked}, typed ${JSON.stringify(row.typed)}, ${row.shown.current}; chose ${ticked}, ${JSON.stringify(typed)}, ${current}`);
      }
    }
  }
}

export const holdsText = (s: UploadState) => ('files' in s ? s.files : []).some((f) => f.status.s === 'read' && Object.keys(f.status.choices.typed ?? {}).length > 0);

export function checkTypedBlocks(s: UploadState, view: UploadView, inputs: PersonInputs, fail: Fail) {
  if (s.phase !== 'open' && s.phase !== 'saveFailed') return;
  const at = new Set(view.save.blockers.map((b) => b.at));
  for (const [key, { typed }] of inputs) {
    if (!typed) continue;
    if (view.save.enabled) fail('L3', `Save on while ${key} holds text`);
    if (!at.has(key)) fail('L3', `no blocker at ${key}, which holds text`);
  }
}

// editUnit is the unit the edit was typed in.
type Entered = { typed: TypedText | null; edit: number | undefined; editUnit?: CellUnit };

export function expectedInput(change: ChoiceChange, at: OfferedValue, lab: boolean, was: Entered): Entered {
  const unknownCore = at.kind === 'core' && !known(at.value.metric);
  const kept = { edit: was.edit, editUnit: was.editUnit };
  if ('tick' in change) return change.on ? was : { typed: null, ...kept };
  if ('edit' in change) return unknownCore ? was : { typed: null, edit: change.value === null || !Number.isFinite(change.value) ? undefined : change.value, editUnit: undefined };
  if (!('typed' in change)) return was;
  if (unknownCore || !lab) return was;
  if (!change.text.trim()) return { typed: null, ...kept };
  const commit = typedCommit(change.text, at, was.edit, change.unit, was.editUnit);
  if (!commit) return was;
  if (commit.kind === 'hold') return { typed: { text: change.text, unit: change.unit }, ...kept };
  return commit.kind === 'edit' ? { typed: null, edit: commit.value, editUnit: change.unit ?? undefined } : { typed: null, ...kept };
}

const refOf = (c: ChoiceChange): string | null => ('tick' in c ? c.tick : 'replace' in c ? c.replace : 'edit' in c ? c.edit : 'typed' in c ? c.typed : null);

export function keepInputs(s: UploadState, inputs: Map<string, Entered>, chose: { id: string; change: ChoiceChange; taken: boolean } | null, fail: Fail) {
  if (!('files' in s)) { inputs.clear(); return; }
  const named = chose?.taken ? refOf(chose.change) : null;
  for (const f of s.files) {
    if (f.status.s !== 'read') continue;
    const lab = f.status.extraction.classification === 'lab_report';
    for (const at of offeredValues(f.status.extraction)) {
      const key = `${f.id}:${at.ref}`;
      const was = inputs.get(key) ?? { typed: null, edit: undefined, editUnit: undefined };
      const want = chose && named === at.ref && chose.id === f.id ? expectedInput(chose.change, at, lab, was) : was;
      const now = { typed: f.status.choices.typed?.[at.ref] ?? null, edit: f.status.choices.edits[at.ref], editUnit: f.status.choices.editUnits?.[at.ref] };
      if (JSON.stringify(want) !== JSON.stringify(now)) fail('L7', `${key} holds ${JSON.stringify(now)}, the person's events left ${JSON.stringify(want)}`);
      inputs.set(key, want);
    }
  }
}

// Use text the row does not already hold so the choices always change.
const freshText = (held: TypedText | undefined) => (held?.text === 'abc' ? 'abd' : 'abc');

export function checkInputKind(s: UploadState, review: UploadReview, list: UploadList, now: string, fail: Fail) {
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  for (const { lf, st } of labReads(s, review)) {
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${lf.fileId}:${at.ref}`);
      if (!row) continue;
      const change: ChoiceChange = { typed: at.ref, text: freshText(st.choices.typed?.[at.ref]), unit: at.kind === 'core' ? 'si' : null };
      const after = choose(st.choices, change, now, st.extraction);
      const takes = after !== null && JSON.stringify(after) !== JSON.stringify(st.choices);
      if ((row.input === 'number') !== takes) fail('L8', `${row.key} says input ${row.input}; a typed change ${takes ? 'changes' : 'leaves'} its choices`);
      if (row.input === 'none' && (st.choices.typed?.[at.ref] !== undefined || st.choices.edits[at.ref] !== undefined)) fail('L8', `${row.key} takes no input but holds some`);
    }
  }
}

const unselected = (review: UploadReview, v: ClassifiedValue) =>
  (v.group === 'unsure' && v.reasons.includes('conflict') && (!!v.copy || !review.labFiles[v.file].replacing.includes(v.ref)))
  || (v.group === 'notSaved' && (v.reason === 'futureDay' || v.reason === 'futureCoreDay'));

export function checkOneQuantity(s: UploadState, review: UploadReview, view: UploadView, list: UploadList, unitOf: (m: MetricType) => CellUnit, fail: Fail) {
  const classified = new Map(review.classification.values.map((v) => [`${v.file}:${v.ref}`, v]));
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  const open = s.phase === 'open' || s.phase === 'saveFailed';
  for (const v of review.classification.values) {
    if (v.sent && !v.writes && v.group === 'unsure' && v.reasons.includes('outOfRange') && !(v.refusal && 'measurement' in v.refusal)) fail('L4', `${v.file}:${v.ref} is refused with no refusal of its own${v.copy ? ' (a copy)' : ''}`);
  }
  const blocked = new Set(view.save.blockers.map((b) => b.at));
  for (const { lf, i, st } of labReads(s, review)) {
    for (const at of offeredValues(st.extraction)) {
      const key = `${lf.fileId}:${at.ref}`;
      const row = byKey.get(key);
      const v = classified.get(`${i}:${at.ref}`);
      if (!row || !v) continue;
      const typed = st.choices.typed?.[at.ref];
      const metric = at.kind === 'core' && known(at.value.metric) ? at.value.metric : null;
      const candidate = st.choices.edits[at.ref] ?? (at.kind === 'core' ? at.value.valueSI : at.value.value);
      const range = !typed && metric ? rangeFault(cellRange(metric, 'si'), candidate) : null;
      const pair = !typed && !range && v.sent && !v.writes && v.group === 'unsure' && v.reasons.includes('outOfRange');
      const fault = !!typed || !!range || pair;
      if ((row.error !== null) !== fault) fail('L4', `${key} error ${JSON.stringify(row.error)}, fault ${fault} (candidate ${candidate}${typed ? `, held "${typed.text}"` : ''})`);
      if (range && row.error !== rangeMessage(metric!, unitOf(metric!), range)) fail('L4', `${key} says ${row.error}, not the range in ${unitOf(metric!)}`);
      if (typed && ![NUMERIC_SYNTAX_GUIDANCE, ENTER_A_NUMBER, commaQuestion(typed.text.trim())].includes(row.error)) fail('L4', `${key} holds "${typed.text}" and says ${row.error}`);
      const ticked = st.choices.ticks[at.ref] ?? true;
      const blocks = !!typed;
      const refused = !typed && ticked && fault && !unselected(review, v) && at.kind === 'core';
      if (open && blocked.has(key) !== blocks) fail('L4', `${key} blocker ${blocked.has(key)}, expected ${blocks} (status ${row.status.kind})`);
      if ((row.status.kind === 'error') !== blocks) fail('L4', `${key} status ${row.status.kind}, blocks ${blocks}`);
      if ((row.status.kind === 'refused') !== refused) fail('L4', `${key} status ${row.status.kind}, refused ${refused}`);
    }
  }
}

export function checkNoSilentNonWrite(s: UploadState, review: UploadReview, list: UploadList, fail: Fail) {
  if (s.phase !== 'open' && s.phase !== 'saveFailed') return;
  const written = review.classification.values.filter((v) => v.sent && v.writes).map((v) => `${review.labFiles[v.file].fileId}:${v.ref}`).sort();
  const saves = list.rows.filter((r) => r.saves).map((r) => r.key).sort();
  if (JSON.stringify(saves) !== JSON.stringify(written)) fail('L5', `rows that save ${JSON.stringify(saves)}, written ${JSON.stringify(written)}`);
  if (written.length !== review.classification.rows.length) fail('L5', 'written values != rows');
  for (const r of list.rows) if (r.ticked && !r.saves && !r.caption) fail('L5', `${r.key} is ticked, saves nothing and says nothing (${r.status.kind})`);
}

export function checkKeysKept(before: UploadList, after: UploadList, fail: Fail) {
  const keys = (l: UploadList) => l.rows.map((r) => `${r.key} ${r.section}`).join(',');
  if (keys(before) !== keys(after)) fail('L1', `a choice changed the rows: ${keys(before)} -> ${keys(after)}`);
}

const entered = (st: Read, ref: string) => st.choices.ticks[ref] !== undefined || st.choices.replace[ref] !== undefined
  || st.choices.edits[ref] !== undefined || st.choices.typed?.[ref] !== undefined;

const UNLIFTABLE = ['unit', 'noUnit', 'urine', 'unreadable', 'futureDay', 'futureCoreDay'];

function needsCheck(st: Read, at: OfferedValue, v: ClassifiedValue, error: string | null): boolean {
  const read = !!at.value.question || (at.kind === 'core' && !!at.value.unitGuessed);
  const ticked = st.choices.ticks[at.ref] ?? true;
  const fixed = ticked && ((v.group === 'saved' && !v.copy && !('duplicate' in v && v.duplicate)) || (v.group === 'notSaved' && UNLIFTABLE.includes(v.reason)));
  return (v.group === 'unsure' && v.reasons.length > 0) || (read && !fixed) || error !== null;
}

export function checkWhy(s: UploadState, review: UploadReview, list: UploadList, fail: Fail) {
  const classified = new Map(review.classification.values.map((v) => [`${v.file}:${v.ref}`, v]));
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  let unworded = false;
  for (const { lf, i, st } of labReads(s, review)) {
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${lf.fileId}:${at.ref}`);
      const v = classified.get(`${i}:${at.ref}`);
      if (!row || !v) continue;
      const words = [at.value.question, at.kind === 'core' && at.value.unitGuessed ? REVIEW_CELL_TEXT.checkUnit : undefined].filter(Boolean);
      if (JSON.stringify(row.reasons) !== JSON.stringify(words)) fail('L9', `${row.key} reasons ${JSON.stringify(row.reasons)}, read ${JSON.stringify(words)}`);
      const person = entered(st, at.ref);
      const unsure = v.group === 'unsure' && v.reasons.length > 0;
      const check = needsCheck(st, at, v, row.error);
      if (row.attention !== (check || person)) fail('L9', `${row.key} attention ${row.attention}; needs checking ${check}, entered ${person} (${row.status.kind})`);
      if (row.attention && unsure && !row.caption && !row.reasons.length && !row.error) unworded = true;
      if (!row.attention || row.caption || row.reasons.length || row.error || person || list.checkNote) continue;
      fail('L9', `${row.key} needs attention and says nothing, with no group note (${row.status.kind}, ${JSON.stringify(v)})`);
    }
  }
  if (list.checkNote !== (unworded ? IMPORT_REVIEW_TEXT.checkFooter : null)) fail('L9', `group note ${JSON.stringify(list.checkNote)}; a row unsure with no words of its own: ${unworded}`);
}

export function checkHeading(s: UploadState, review: UploadReview, list: UploadList, fail: Fail) {
  const classified = new Map(review.classification.values.map((v) => [`${v.file}:${v.ref}`, v]));
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  let checks = 0;
  for (const { lf, i, st } of labReads(s, review)) {
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${lf.fileId}:${at.ref}`);
      const v = classified.get(`${i}:${at.ref}`);
      if (row && v && needsCheck(st, at, v, row.error)) checks++;
    }
  }
  const quiet = list.rows.filter((r) => !r.attention).length;
  if (list.check !== (checks ? IMPORT_REVIEW_TEXT.checkTitle(checks) : null)) fail('L10', `heading ${JSON.stringify(list.check)} over ${checks} rows that need checking`);
  if (list.showAll !== (quiet ? IMPORT_REVIEW_TEXT.showAll(quiet) : null)) fail('L10', `Show all ${JSON.stringify(list.showAll)} over ${quiet} quiet rows`);
}

const AGAIN = ', another reading';
export function checkNames(s: UploadState, review: UploadReview, list: UploadList, now: string, note: (gap: string) => void, fail: Fail) {
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  const bases = new Map<string, string[]>();
  for (const { lf, st } of labReads(s, review)) {
    const file = ('files' in s ? s.files : []).find((f) => f.id === lf.fileId)!;
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${lf.fileId}:${at.ref}`);
      if (!row) continue;
      const base = row.name.endsWith(AGAIN) ? row.name.slice(0, -AGAIN.length) : row.name;
      const filed = lf.days[at.ref] ?? null;
      const day = filed === null ? null : validDay(filed, { now })?.slice(0, 10);
      const want = `${row.label} value from ${uploadFileName(file)}`;
      if (day === null ? base !== want : day ? base !== `${want}, ${longDate(day)}` : !base.startsWith(want)) fail('L11', `${row.key} named ${JSON.stringify(row.name)}, from ${JSON.stringify(want)} on ${day}`);
      bases.set(base, [...(bases.get(base) ?? []), row.name]);
      if (row.replaces && day && row.replaceLabel !== REVIEW_CELL_TEXT.replaceLabel(row.label, longDate(day)!)) fail('L11', `${row.key} Replace named ${JSON.stringify(row.replaceLabel)}`);
    }
  }
  const replaces = list.rows.flatMap((r) => (r.replaceLabel ? [r.replaceLabel] : []));
  if (new Set(replaces).size < replaces.length) note('replaceLabelShared');
  for (const [base, names] of bases) {
    if (names.length >= 3) { note('thirdReadingShared'); continue; }
    if (names.length === 2 && names.filter((n) => n === base).length !== 1) fail('L11', `two rows named ${JSON.stringify(names)}`);
  }
}

export function checkDayNames(s: UploadState, list: UploadList, note: (gap: string) => void, fail: Fail) {
  const files = new Map(('files' in s ? s.files : []).map((f) => [f.id, uploadFileName(f)]));
  const seen = new Map<string, string>();
  for (const d of list.days) {
    if (d.source !== 'test' && d.label !== DAY_CONTROL_TEXT.previous) fail('L12', `${d.key} labelled ${JSON.stringify(d.label)}`);
    if (d.source === 'column' && d.printedLine !== longDate(d.printed)) fail('L12', `${d.key} printed line ${JSON.stringify(d.printedLine)}`);
    const name = [d.label, d.source === 'column' ? d.printedLine : '', files.get(d.fileId)].filter(Boolean).join(', ');
    if (d.fileName !== files.get(d.fileId) || d.name !== name) fail('L12', `${d.key} file ${JSON.stringify(d.fileName)}, named ${JSON.stringify(d.name)}; want ${JSON.stringify(name)}`);
    const other = seen.get(name);
    if (other !== undefined) {
      if (other !== d.fileId && files.get(other) === files.get(d.fileId)) { note('sameNamedFileDays'); continue; }
      fail('L12', `two day controls named ${JSON.stringify(name)}`);
    }
    seen.set(name, d.fileId);
  }
}
