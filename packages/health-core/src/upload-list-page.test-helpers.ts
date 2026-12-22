// Keep the oracle independent of what uploadList and uploadListPage computed.
import { isOfferedRef, offeredValues } from './import-review';
import { DAY_NOT_HAPPENED } from './lab-series';
import { LPA_UNITS, UNIT_DEFS, type MetricType } from './units';
import type { CellUnit } from './cell-unit';
import { inFlight, type UploadState } from './upload-flow';
import type { UploadList } from './upload-list';
import type { UploadReview } from './upload-review';
import type { ListPage } from './upload-list-page';
import { DAY_CONTROL_TEXT, UPLOAD_TEXT } from './upload-text';
import type { UploadView } from './upload-view';

type Fail = (prop: string, msg: string) => never;
type Read = Extract<Extract<UploadState, { files: unknown }>['files'][number]['status'], { s: 'read' }>;
const known = (metric: string): metric is MetricType => Object.prototype.hasOwnProperty.call(UNIT_DEFS, metric);
const reads = (s: UploadState) => ('files' in s ? s.files : []).flatMap((f) => (f.status.s === 'read' ? [{ id: f.id, st: f.status as Read }] : []));
const labelOf = (metric: MetricType, unit: CellUnit) => (unit === 'si' || unit === 'conventional' ? UNIT_DEFS[metric].label[unit] : unit);

export function checkUnits(s: UploadState, list: UploadList, unitOf: (m: MetricType) => CellUnit, fail: Fail) {
  const byKey = new Map(list.rows.map((r) => [r.key, r]));
  for (const { id, st } of reads(s)) {
    if (st.extraction.classification !== 'lab_report') continue;
    for (const at of offeredValues(st.extraction)) {
      const row = byKey.get(`${id}:${at.ref}`);
      if (!row) continue;
      if (at.kind !== 'core' || !known(at.value.metric)) {
        const own = at.kind === 'core' ? at.value.displayUnit : at.value.unit;
        if (JSON.stringify(row.unit) !== JSON.stringify({ label: own, typeIn: null, toggle: null, choices: null, current: null })) fail('L13', `${row.key} unit ${JSON.stringify(row.unit)}, printed ${own}`);
        continue;
      }
      const metric = at.value.metric;
      const typed = st.choices.typed?.[at.ref];
      const typeIn = typed?.unit ?? unitOf(metric);
      if (row.unit.typeIn !== typeIn || row.unit.label !== labelOf(metric, typeIn)) fail('L13', `${row.key} shows unit ${JSON.stringify(row.unit.label)} (${row.unit.typeIn}), ${typed ? `held text typed in ${typed.unit}` : `read in ${unitOf(metric)}`}`);
      const two = !typed && metric !== 'lpa' && UNIT_DEFS[metric].label.si !== UNIT_DEFS[metric].label.conventional;
      const toggle = two ? (unitOf(metric) === 'si' ? 'conventional' : 'si') : null;
      if (row.unit.toggle !== toggle) fail('L13', `${row.key} toggles to ${row.unit.toggle}, want ${toggle}${typed ? ' (holds text)' : ''}`);
      if (JSON.stringify(row.unit.choices) !== JSON.stringify(!typed && metric === 'lpa' ? LPA_UNITS : null)) fail('L13', `${row.key} choices ${JSON.stringify(row.unit.choices)}${typed ? ' (holds text)' : ''}`);
      const current = metric === 'lpa' ? labelOf(metric, unitOf(metric)) : null;
      if (row.unit.current !== current || (current && row.shown.unit !== current)) fail('L13', `${row.key} current ${row.unit.current}, shown in ${row.shown.unit}; reads ${unitOf(metric)}`);
      if (row.unit.choices && !row.unit.choices.includes(row.unit.current!)) fail('L13', `${row.key} current ${row.unit.current} not among ${JSON.stringify(row.unit.choices)}`);
    }
  }
}

function calendarDay(x: string | null | undefined): string | null {
  const m = x ? /^(\d{4})-(\d{2})-(\d{2})(?:[T ]|$)/.exec(x) : null;
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? `${m[1]}-${m[2]}-${m[3]}` : null;
}
function today(now: string): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function checkDayWords(s: UploadState, list: UploadList, now: string, fail: Fail) {
  for (const d of list.days) {
    const want = dayWant(s, d, now);
    if (!want) { fail('L14', `${d.key} names no read file`); return; }
    const got = { day: d.day, picker: d.picker, hint: d.hint };
    if (JSON.stringify(got) !== JSON.stringify(want.want)) fail('L14', `${d.key} picked ${JSON.stringify(want.pick)} (printed ${want.printed}) shows ${JSON.stringify(got)}; want ${JSON.stringify(want.want)}`);
  }
}

export function dayWant(s: UploadState, d: UploadList['days'][number], now: string) {
  const day0 = today(now);
  const come = (d: string | null) => (d && d <= day0 ? d : null);
  const st = reads(s).find((f) => f.id === d.fileId)?.st;
  if (!st) return null;
  const x = st.extraction;
  const c = st.choices;
  const test = come(calendarDay(c.testDay ?? x.reportDate));
  const before = (pick: string | null) => { const p = come(calendarDay(pick)); return p && (!test || p < test) ? p : null; };
  const month = [...(x.values ?? []), ...(x.additionalValues ?? [])].find((v) => v.printedMonth)?.printedMonth ?? null;
  const pick = d.source === 'test' ? c.testDay : d.source === 'previous' ? c.previousDay : c.columnDays?.[d.printed] ?? null;
  const day = d.source === 'test' ? test : d.source === 'previous' ? before(pick) : pick === null ? d.printed : before(pick);
  const shown = calendarDay(pick ?? (d.source === 'test' ? x.reportDate : null));
  const limits = d.source === 'test' ? DAY_CONTROL_TEXT.pickDay(null, null) : DAY_CONTROL_TEXT.pickDay(d.source === 'previous' ? month : null, test);
  const asks = d.source === 'test' ? UPLOAD_TEXT.undatedTitle : limits;
  const want = day ? { day, picker: day, hint: null }
    : { day: null, picker: shown, hint: shown && shown > day0 ? DAY_NOT_HAPPENED : pick !== null ? limits : asks };
  return { want, pick, printed: x.reportDate };
}

export function checkLetters(s: UploadState, view: UploadView, page: ListPage, fail: Fail) {
  const want = (view.documents?.rows ?? []).map((d) => {
    const doc = reads(s).find((f) => f.id === d.fileId)?.st.extraction.document;
    return { fileId: d.fileId, text: doc?.contentMarkdown ?? '' };
  });
  if (JSON.stringify(page.letters.map(({ fileId, text }) => ({ fileId, text }))) !== JSON.stringify(want)) fail('L15', `letters ${JSON.stringify(page.letters.map((l) => [l.fileId, l.text.slice(0, 20)]))}, view lists ${JSON.stringify(want.map((l) => l.fileId))}`);
}

export function checkSaveBar(s: UploadState, review: UploadReview, view: UploadView, page: ListPage, fail: Fail) {
  if (page.save !== (s.phase === 'saving' ? 'Saving...' : view.save.label)) fail('L16', `save says ${JSON.stringify(page.save)} in ${s.phase}`);
  const offered = review.classification.values.some((v) => isOfferedRef(v.ref) && ['sure', 'unsure', 'waiting'].includes(v.group));
  const nothing = !inFlight(s) && !offered && view.save.label === UPLOAD_TEXT.saveBoth(0, 0) && !view.documents;
  if (page.close !== (s.phase === 'done' ? view.doneLabel : nothing ? 'Close' : 'Cancel')) fail('L16', `close ${JSON.stringify(page.close)} with ${offered ? 'values offered' : 'no value offered'}, ${inFlight(s)} in flight, Save "${view.save.label}"`);
}
