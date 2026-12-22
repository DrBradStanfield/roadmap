import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { UNDATED_PREVIOUS } from './lab-extraction';
import { slotOfRow, validDay } from './record-edits';
import { DAY_NOT_HAPPENED, LAB_DAY_REFUSAL } from './lab-series';
import { PRESSURE_ORDER } from './validation';
import { inFlight, type UploadState } from './upload-flow';
import type { UploadReview } from './upload-review';
import type { UploadView } from './upload-view';
import { FIX_ERRORS_TEXT, UPLOAD_TEXT } from './upload-text';
import { mulberry32, seedIds, withSeededIds, NOW, type Setup, type Step, rowsOf, allRows, Failure, valueRecordedAt } from './upload-view.property.base.test-helpers';
import { Run } from './upload-view.property.run.test-helpers';
import { genStep, genSetup } from './upload-view.property.gen.test-helpers';

async function replay(seed: number, setup: Setup, steps: Step[]): Promise<Failure | null> {
  seedIds(seed, 'run');
  const run = new Run(setup, () => {});
  try { for (const step of steps) await run.apply(step); } catch (e) { if (e instanceof Failure) return e; throw e; }
  return null;
}

async function minimise(seed: number, setup: Setup, steps: Step[], prop: string): Promise<Step[]> {
  let cur = steps;
  for (let i = cur.length - 1; i >= 0; i--) {
    const next = [...cur.slice(0, i), ...cur.slice(i + 1)];
    const f = await replay(seed, setup, next);
    if (f?.prop === prop) cur = next;
  }
  return cur;
}

// Synthetic values, names and hashes only. Failures print the setup and minimised steps.
const brief = (setup: Setup) => JSON.stringify({
  files: Object.fromEntries(Object.entries(setup.extractions).map(([id, x]) => [id, x.classification !== 'lab_report' ? x.classification
    : { reportDate: x.reportDate, values: [...(x.values ?? []).map((v) => `${v.metric} ${v.valueSI} ${v.recordedAt ?? '-'}${v.question ? ' q' : ''}${v.unitGuessed ? ' guessed' : ''}`), ...(x.additionalValues ?? []).map((v) => `${v.name} ${v.value} ${v.unit} ${v.recordedAt ?? '-'}`)], refused: x.refusedValues?.length ?? 0 }])),
  record: rowsOf(setup.record).map((row) => `${row.id.slice(0, 4)} ${slotOfRow(row)} ${row.value} ${row.status}`),
  cloud: setup.cloud,
});

const lostBefore = (run: Run) => run.lostReplace;

const waitsNotBefore = (review: UploadReview, s: UploadState) => review.labFiles.some((lf) => {
  const f = 'files' in s ? s.files.find((x) => x.id === lf.fileId) : undefined;
  if (f?.status.s !== 'read') return false;
  const { extraction, choices } = f.status;
  return lf.waits.some((ref) => {
    const pick = validDay(choices.columnDays?.[valueRecordedAt(extraction, ref) ?? ''] ?? undefined, { now: NOW })?.slice(0, 10);
    return !!pick && !!lf.day && pick >= lf.day.slice(0, 10);
  });
});

const movedColumn = (view: UploadView, review: UploadReview, s: UploadState) => (view.reviewed ?? []).some((w) => {
  const f = 'files' in s ? s.files.find((x) => x.id === w.file) : undefined;
  const lf = review.labFiles.find((x) => x.fileId === w.file);
  const printed = f?.status.s === 'read' ? valueRecordedAt(f.status.extraction, w.ref) : undefined;
  const day = lf?.days[w.ref]?.slice(0, 10);
  return !!printed && printed !== UNDATED_PREVIOUS && !!day && day !== printed && allRows(view).some((row) => row.fileId === w.file && row.ref === w.ref && row.day === day);
});

export const SEEDS = 3000;

// Reach counts steps or sequences. Gaps list the seeds that saw each gap.
export interface Sweep { reach: Record<string, number>; gaps: Record<string, number[]> }

export const sweepSeeds = (from: number, to: number, out?: string): Promise<Sweep> => withSeededIds(() => sweep(from, to, out));

async function sweep(from: number, to: number, out?: string): Promise<Sweep> {
  const gaps: Record<string, number[]> = {};
  const reach = {
    steps: 0, saved: 0, saveFailedThenSaved: 0, replacing: 0, corrections: 0, changedBeforeSave: 0, blockedFix: 0, blockedDay: 0, conflicts: 0, documents: 0,
    merges: 0, replaceLost: 0, changedBeforeTap: 0, freedBeforeCommit: 0, skipped: 0, unstored: 0, archiveOnly: 0, copies: 0, alreadySaved: 0, futureDay: 0, undatedPrevious: 0, pressureRefused: 0, limitTicked: 0, labAsCore: 0, edited: 0, noOriginalSaved: 0, columnMoved: 0, columnNotBefore: 0,
    k1DayChanges: 0, k4Unpromised: 0, conventionalShown: 0, blockedAtColumn: 0, blockedAtRowAndDay: 0,
    typedRefused: 0, typedSavedAfter: 0, sameNamed: 0, listAlreadyInRecord: 0, listWaits: 0, listSameDayTicked: 0, listCopyError: 0, unsentBlocked: 0, tickOnHeld: 0, inputNone: 0,
    listReasons: 0, listHeading: 0, anotherReading: 0, replaceNamed: 0, listCheckNote: 0, editUnitKept: 0, twoColumns: 0, zipMembers: 0, longName: 0, touchedUncounted: 0,
    heldBesideToggle: 0, dayNotHappened: 0, dayLimits: 0, lettersShown: 0, closeWord: 0, savingWord: 0,
  };
  for (let seed = from; seed <= to; seed++) {
    const r = mulberry32(seed);
    seedIds(seed, 'setup');
    const setup = genSetup(r, seed % 2 ? 'si' : 'conventional');
    seedIds(seed, 'run');
    const run = new Run(setup, (gap) => { const seeds = (gaps[gap] ??= []); if (seeds[seeds.length - 1] !== seed) seeds.push(seed); });
    const steps: Step[] = [];
    const phase = { saves: 0, chosen: 0, resolved: 0 };
    for (let i = 0; i < 200; i++) {
      const step = genStep(r, run, phase);
      if (!step) break;
      steps.push(step);
      try { await run.apply(step); } catch (e) {
        if (!(e instanceof Failure)) throw e;
        const small = await minimise(seed, setup, steps, e.prop);
        throw new Error(`${e.message}\nseed ${seed}, step ${i}\nsetup: ${brief(setup)}\nminimised steps: ${JSON.stringify(small)}`);
      }
      reach.steps++;
      const lastView = run.last?.view;
      if (lastView && run.setup.system === 'conventional' && allRows(lastView).some((row) => row.shown?.unit === 'mg/dL')) reach.conventionalShown++;
      if (lastView?.save.blockers.some((b) => b.at.includes('|printed:'))) reach.blockedAtColumn++;
      if (lastView && lastView.save.blockers.some((b) => b.why === FIX_ERRORS_TEXT) && lastView.save.blockers.some((b) => b.why === UPLOAD_TEXT.chooseDay)) reach.blockedAtRowAndDay++;
      if (step.type === 'save' && run.s.phase === 'done') reach.corrections += run.corrections;
      if (step.type === 'save' && run.s.phase === 'done' && run.last && movedColumn(run.last.view, run.last.review, run.s)) reach.columnMoved++;
      if (run.s.phase === 'done') { reach.saved++; if (phase.saves) reach.saveFailedThenSaved++; if (run.s.files.some((f) => f.original === false)) reach.noOriginalSaved++; }
      if (step.type === 'save' && step.meanwhile) reach.changedBeforeSave++;
      if (step.type === 'event' && step.e.type === 'chose' && 'tick' in step.e.change && step.e.change.on && run.inputs.get(`${step.e.id}:${step.e.change.tick}`)?.typed) reach.tickOnHeld++;
      if (run.last?.list.rows.some((row) => row.input === 'none')) reach.inputNone++;
      if (step.type === 'tap') reach.changedBeforeTap++;
      if (step.type === 'save' && step.free) reach.freedBeforeCommit++;
      if ((step.type === 'record' || (step.type === 'save' && step.meanwhile)) && step.merge) reach.merges++;
      if (step.type === 'delete' && lostBefore(run)) reach.replaceLost++;
      if (step.type === 'save' && run.s.phase === 'done') { reach.skipped += run.saved.skipped; reach.unstored += run.saved.unstored; reach.archiveOnly += run.saved.archiveOnly; }
      const v = run.last?.view;
      const list = run.last?.list;
      if (list && run.s.phase === 'open') {
        if ('files' in run.s && new Set(run.s.files.map((f) => f.name)).size < run.s.files.length && list.rows.length) reach.sameNamed++;
        if (list.rows.some((r) => r.status.kind === 'alreadyInRecord')) reach.listAlreadyInRecord++;
        if (list.rows.some((r) => r.reasons.length)) reach.listReasons++;
        if (list.check) reach.listHeading++;
        if (list.rows.some((r) => r.name.endsWith(', another reading'))) reach.anotherReading++;
        if (list.rows.some((r) => r.replaceLabel)) reach.replaceNamed++;
        if (list.checkNote) reach.listCheckNote++;
        if (list.rows.some((r) => r.name.includes('labs.zip/'))) reach.zipMembers++;
        if (list.days.some((d) => d.fileName.startsWith('a very long'))) reach.longName++;
        if (list.check === null && list.rows.some((r) => r.attention)) reach.touchedUncounted++;
        if (run.s.files.some((f) => f.status.s === 'read' && f.status.choices.editUnits)) reach.editUnitKept++;
        if (list.days.some((d, i) => d.source === 'column' && list.days.some((e, j) => j !== i && e.source === 'column' && e.fileId === d.fileId))) reach.twoColumns++;
        if (list.rows.some((r) => r.status.kind === 'waits')) reach.listWaits++;
        if (list.rows.some((r) => r.typed && r.shown.cell && list.rows.some((o) => o !== r && o.unit.toggle && o.shown.cell?.metric === r.shown.cell!.metric))) reach.heldBesideToggle++;
        if (list.days.some((d) => d.chosen && !d.day && d.hint === DAY_NOT_HAPPENED)) reach.dayNotHappened++;
        if (list.days.some((d) => d.chosen && !d.day && d.hint !== DAY_NOT_HAPPENED)) reach.dayLimits++;
        if (run.last!.page.letters.some((l) => l.text)) reach.lettersShown++;
        if (run.last!.page.close === UPLOAD_TEXT.close) reach.closeWord++;
        if (list.rows.some((r) => r.status.kind === 'sameDay' && r.ticked)) reach.listSameDayTicked++;
        if (list.rows.some((r) => r.status.kind === 'error' && r.error !== null && !allRows(v!).some((x) => x.fileId === r.fileId && x.ref === r.ref && x.error))) reach.listCopyError++;
        if (v?.save.blockers.some((b) => b.why === FIX_ERRORS_TEXT && run.last!.review.classification.values.some((c) => !c.sent && `${run.last!.review.labFiles[c.file].fileId}:${c.ref}` === b.at))) reach.unsentBlocked++;
      }
      if (v && run.s.phase === 'open' && !inFlight(run.s)) {
        if (v.save.why === FIX_ERRORS_TEXT) reach.blockedFix++;
        if (v.save.why === UPLOAD_TEXT.chooseDay) reach.blockedDay++;
        if (allRows(v).some((row) => row.replacing)) reach.replacing++;
        if (allRows(v).some((row) => row.conflict)) reach.conflicts++;
        if (v.documents) reach.documents++;
        if (allRows(v).some((row) => row.copy)) reach.copies++;
        if (v.alreadySaved) reach.alreadySaved++;
        if (v.sections.some((x) => x.kind === 'notSaved' && x.lines.some((l) => l.includes(LAB_DAY_REFUSAL) || l.includes(DAY_NOT_HAPPENED)))) reach.futureDay++;
        if (allRows(v).some((row) => row.error === PRESSURE_ORDER)) reach.pressureRefused++;
        if (allRows(v).some((row) => row.ticked && row.value?.startsWith('<'))) reach.limitTicked++;
        if (allRows(v).some((row) => row.ticked && row.ref[0] === 'a' && row.label === 'LDL Cholesterol')) reach.labAsCore++;
        if (run.s.files.some((f) => f.status.s === 'read' && Object.keys(f.status.choices.edits).length)) reach.edited++;
        if (run.last && waitsNotBefore(run.last.review, run.s)) reach.columnNotBefore++;
        if (allRows(v).some((row) => run.last?.view.reviewed?.some((w) => w.file === row.fileId && w.ref === row.ref) && run.s.phase === 'open' && run.s.files.some((f) => f.id === row.fileId && f.status.s === 'read' && valueRecordedAt(f.status.extraction, row.ref) === UNDATED_PREVIOUS))) reach.undatedPrevious++;
      }
    }
    reach.k1DayChanges += run.k1;
    reach.k4Unpromised += run.k4;
    reach.savingWord += run.savingWords;
    reach.typedRefused += run.typedRefused;
    if (run.typedRefused && run.s.phase === 'done') reach.typedSavedAfter++;
  }
  if (out) writeFileSync(`${out}.${from}-${to}.json`, JSON.stringify({ reach, gaps: Object.fromEntries(Object.entries(gaps).map(([k, v]) => [k, { seqs: v.length, first: v.slice(0, 5) }])) }, null, 1));
  return { reach, gaps };
}

export const PARTS = 6;

// Each entry lists the only parts that assert that counter. Part numbers start at 1.
export const REACHED_ONLY_IN: Record<string, number[]> = {};

export function sweepPart(part: number, out?: string): void {
  const size = SEEDS / PARTS;
  const from = (part - 1) * size + 1;
  const to = part * size;
  describe('upload-view property: the list view against Save (US-52 AC8c, US-13 AC13)', () => {
    it(`holds for seeds ${from}-${to} of ${SEEDS} seeded uploads, P1-P6 after every step`, async () => {
      const { reach } = await sweepSeeds(from, to, out);
      expect(reach.steps).toBeGreaterThan((20000 * size) / SEEDS);
      for (const [name, k] of Object.entries(reach)) if (REACHED_ONLY_IN[name]?.includes(part) ?? true) expect([name, k > 0]).toEqual([name, true]);
      for (const [name, parts] of Object.entries(REACHED_ONLY_IN)) expect([name, name in reach && parts.length > 0 && parts.every((p) => p >= 1 && p <= PARTS)]).toEqual([name, true]);
    }, 90_000);
  });
}
