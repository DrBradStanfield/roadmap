import { bulkRowTarget } from './bulk-row-target';
import { slotOfRow } from './record-edits';
import { slotKey } from './record-edit-rules';
import type { BulkRow } from './record-edits-bulk';
import { mergeFiles } from './merge';
import type { RoadmapFile } from './roadmap-file';
import { initialUpload, transition, type UploadState } from './upload-flow';
import { candidates } from './upload-candidates';
import { uploadSavePlan } from './upload-plan';
import { lostReplaces, uploadReview, type UploadReview } from './upload-review';
import { uploadSave, type UploadSaveIO } from './upload-save';
import { uploadView, type UploadView } from './upload-view';
import type { UploadList } from './upload-list';
import { checkKeysKept, holdsText, keepInputs } from './upload-list.test-helpers';
import { checkSaveBar } from './upload-list-page.test-helpers';
import { uploadListPage, type ListPage } from './upload-list-page';
import type { TypedText } from './upload-choices';
import { UPLOAD_TEXT } from './upload-text';
import { NOW, type Setup, type Step, rowsOf, isActive, key, allRows, written, fail, type Note, fullDayChange, checkDayChange, checkFhir, unitsOf, writeRows } from './upload-view.property.base.test-helpers';
import { checkText, checkView } from './upload-view.property.view.test-helpers';

function io(cloud: boolean, failWrites: readonly string[] = []): UploadSaveIO<string> {
  let n = 0;
  return cloud
    ? { stopped: () => false, holds: () => true, original: (id) => `bytes of ${id}`, mimeType: () => 'application/pdf', now: () => NOW, newId: () => `doc-${n++}`,
      write: async (_ref, _bytes, id) => { if (failWrites.includes(id)) throw new Error('The cloud refused it.'); } }
    : { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => { throw new Error('no cloud'); }, now: () => NOW, newId: () => `doc-${n++}` };
}

function doorState(s: UploadState, record: RoadmapFile): UploadState {
  if (!('files' in s) || !s.files.some((f) => f.status.s === 'read' && Object.keys(f.status.choices.replace).length)) return s;
  const lost = lostReplaces(uploadReview(s, record, NOW), s);
  return lost.length ? transition(s, { type: 'replacesLost', lost }).state : s;
}

export class Run {
  s: UploadState;
  record: RoadmapFile;
  last: { view: UploadView; review: UploadReview; list: UploadList; page: ListPage; record: RoadmapFile } | null = null;
  /** Rows the last commit wrote as corrections (Replace). */
  corrections = 0;
  // The last view followed a lost Replace.
  lostReplace = false;
  // Counts from the last commit.
  saved = { skipped: 0, unstored: 0, archiveOnly: 0 };
  constructor(readonly setup: Setup, readonly note: Note) { this.record = setup.record; this.s = initialUpload(setup.platform); }

  // k1 counts day changes compared.
  // k4 counts saving pages with a newly writable row the page never promised.
  k1 = 0;
  k4 = 0;
  // Saving pages checked for Save wording.
  savingWords = 0;
  // Saves refused for held text.
  typedRefused = 0;
  // What the person entered in each row, logged from their own events.
  inputs = new Map<string, { typed: TypedText | null; edit: number | undefined }>();

  async apply(step: Step): Promise<void> {
    const before = this.last?.view;
    const listBefore = this.last?.list;
    const phaseBefore = this.s.phase;
    const dayChange = step.type === 'event' && step.e.type === 'chose' && fullDayChange(step.e.change) ? step.e : null;
    await this.step(step);
    if (this.s.phase === 'saving') this.checkSaving();
    const open = (phase: UploadState['phase']) => phase === 'open' || phase === 'saveFailed';
    if (dayChange && before && this.last && open(phaseBefore) && open(this.s.phase)) { checkDayChange(before, this.last.view, this.s, dayChange); this.k1++; }
    if (step.type === 'event' && step.e.type === 'chose' && listBefore && this.last && open(phaseBefore) && open(this.s.phase)) checkKeysKept(listBefore, this.last.list, fail);
    if (this.s.phase === 'open' && holdsText(this.s)) {
      const saving: UploadState = { ...this.s, phase: 'saving', attempt: 1, reviewed: this.last?.view.reviewed };
      const out = await uploadSave(saving, this.record, NOW, this.setup.cloud, io(this.setup.cloud));
      if (out.ok || out.reason !== 'not-ready') fail('L3', `uploadSave with held text answered ${out.ok ? 'ok' : out.reason}`);
      this.typedRefused++;
    }
  }

  private checkSaving() {
    if (this.s.phase !== 'saving' || !this.s.reviewed) return;
    const promised = new Set(this.s.reviewed.map((v) => key(v.file, v.ref)));
    const review = uploadReview(this.s, this.record, NOW);
    const view = uploadView(this.s, this.record, NOW, review, this.setup.cloud, unitsOf(this.setup));
    if (allRows(view).some((row) => written(review).has(key(row.fileId, row.ref)) && !promised.has(key(row.fileId, row.ref)))) this.k4++;
    const extra = allRows(view).filter((row) => row.saves && !promised.has(key(row.fileId, row.ref)));
    if (extra.length) fail('K4', `drawn as saving but never promised: ${extra.map((row) => key(row.fileId, row.ref)).join(', ')}`);
    if (allRows(view).some((row) => !row.saves && promised.has(key(row.fileId, row.ref)))) this.note('promisedNoLongerWrites');
    checkSaveBar(this.s, review, view, uploadListPage(this.s, this.record, NOW, review, this.setup.cloud), fail);
    this.savingWords++;
  }

  private async step(step: Step): Promise<void> {
    if (step.type === 'event') this.s = doorState(this.s, this.record);
    const takesChoices = this.s.phase === 'open' || this.s.phase === 'saveFailed';
    if (step.type === 'event' && step.e.type === 'saveStarted') this.s = transition(this.s, { ...step.e, reviewed: this.last?.view.reviewed }).state;
    else if (step.type === 'tap') {
      this.record = this.write(this.record, step.rows, step.merge, step.free);
      this.s = transition(doorState(this.s, this.record), { type: 'saveStarted', reviewed: this.last?.view.reviewed }).state;
    }
    else if (step.type === 'event') this.s = transition(this.s, step.e).state;
    else if (step.type === 'record') this.record = this.write(this.record, step.rows, step.merge);
    else if (step.type === 'delete') this.record = { ...this.record, labValues: this.record.labValues.map((l) => (l.id === step.id ? { ...l, status: 'entered-in-error' as const } : l)), measurements: this.record.measurements.map((m) => (m.id === step.id ? { ...m, status: 'entered-in-error' as const } : m)) };
    else await this.save(step);
    const ch = step.type === 'event' && step.e.type === 'chose' ? step.e : null;
    keepInputs(this.s, this.inputs, ch ? { id: ch.id, change: ch.change, taken: takesChoices } : null, fail);
    if (this.s.phase === 'done' || this.s.phase === 'saving') return;
    if (this.s.phase === 'open' || this.s.phase === 'saveFailed') {
      const door = doorState(this.s, this.record);
      this.lostReplace = door !== this.s;
      this.s = door;
    }
    keepInputs(this.s, this.inputs, null, fail);
    const { view, review, list, page } = checkView(this.s, this.record, this.setup, this.note, this.inputs);
    this.last = { view, review, list, page, record: this.record };
  }

  private write(record: RoadmapFile, rows: BulkRow[], merge: boolean, free: string | null = null): RoadmapFile {
    if (free) record = { ...record, labValues: record.labValues.map((l) => (l.id === free ? { ...l, status: 'entered-in-error' as const } : l)), measurements: record.measurements.map((m) => (m.id === free ? { ...m, status: 'entered-in-error' as const } : m)) };
    if (!merge) return writeRows(record, rows);
    const remote = writeRows({ ...this.setup.record, meta: { ...this.setup.record.meta, lastDeviceId: 'other' } }, rows);
    return mergeFiles(record, remote, { deviceId: 'test', now: NOW });
  }

  private async save(step: Extract<Step, { type: 'save' }>) {
    if (this.s.phase !== 'saving') return;
    const seen = this.last;
    const atSave = step.meanwhile && step.when === 'beforeSave' ? this.write(this.record, step.meanwhile, step.merge, step.free) : this.record;
    const out = await uploadSave(this.s, atSave, NOW, this.setup.cloud, io(this.setup.cloud, this.setup.failWrites));
    if (!out.ok && (atSave === seen?.record || out.reason !== 'not-ready')) fail('P4', `Save was enabled but uploadSave refused: ${out.message}`);
    if (!out.ok) { this.note('refusedAfterChange'); this.record = atSave; this.s = transition(this.s, { type: 'saveFailed', run: this.s.run, attempt: (this.s as { attempt: number }).attempt, message: out.message }).state; return; }
    if (!step.ok) { this.s = transition(this.s, { type: 'saveFailed', run: this.s.run, attempt: (this.s as { attempt: number }).attempt, message: 'The cloud refused the write.' }).state; return; }
    const atCommit = step.meanwhile && step.when === 'beforeCommit' ? this.write(atSave, step.meanwhile, step.merge, step.free) : atSave;
    const { file, outcome } = out.commit(atCommit);
    checkFhir(atCommit, file);
    const added = rowsOf(file).filter((row) => !rowsOf(atCommit).some((b) => b.id === row.id) && isActive(row));
    this.corrections = added.filter((row) => row.correctsId).length;
    this.saved = { skipped: (outcome.skippedValues ?? 0) + (outcome.skippedLabValues ?? 0), unstored: outcome.unstored, archiveOnly: outcome.archived };
    if (added.length !== outcome.values) fail('P2', `outcome says ${outcome.values} values, the commit added ${added.length}`);
    const skipped = (outcome.skippedValues ?? 0) + (outcome.skippedLabValues ?? 0);
    if (seen) {
      const plan = uploadSavePlan(this.s, seen.record, NOW, seen.review, this.setup.cloud);
      const planned = plan.labRows.flatMap((x) => x.rows);
      // A lab is stored in its catalogue unit or as a core value.
      const slotOf = (row: BulkRow) => slotKey(bulkRowTarget(row).slot, bulkRowTarget(row).metric, row.recordedAt);
      const coreValue = new Map(planned.flatMap((row) => (row.kind === 'measurement' ? [[slotOf(row), row.value] as const] : [])));
      const want = planned.map((row) => `${slotOf(row)}|${row.kind === 'measurement' ? row.value : ''}|${row.correctsId ?? ''}`).sort();
      const got = added.map((row) => `${slotOfRow(row)}|${coreValue.has(slotOfRow(row)) ? row.value : ''}|${row.correctsId ?? ''}`).sort();
      const changed = !!step.meanwhile || seen.record !== this.record;
      if (!changed && (JSON.stringify(want) !== JSON.stringify(got) || skipped)) fail('P2', `view planned ${JSON.stringify(want)}, commit added ${JSON.stringify(got)}, skipped ${skipped}`);
      const missing = want.filter((w) => !got.includes(w)).length;
      const reviewed = new Set((this.s.phase === 'saving' ? this.s.reviewed ?? [] : []).map((v) => `${v.file}:${v.ref}`));
      const leftOut = candidates(uploadReview(this.s, atSave, NOW), this.s).filter((c) => c.refused && reviewed.has(`${c.fileId}:${c.ref}`)).length;
      const refused = (outcome.refusedCodes?.length ?? 0) + leftOut;
      if (refused) this.note('refusedAtCommit');
      if (changed && missing !== skipped + refused) fail('P2', `record changed: ${missing} reviewed values not written, ${skipped} counted\nwant ${JSON.stringify(want)}\ngot ${JSON.stringify(got)}`);
      if (got.some((g) => !want.includes(g))) fail('P2', `written but never shown as to be written\nwant ${JSON.stringify(want)}\ngot ${JSON.stringify(got)}`);
      if (outcome.values !== plan.counts.values - skipped - refused) fail('P3', `label promised ${plan.counts.values} values, ${skipped} skipped, done says ${outcome.values}`);
      if (outcome.documents !== plan.counts.documents) fail('P3', `label promised ${plan.counts.documents} documents, done says ${outcome.documents}`);
      const noOriginal = new Set(('files' in this.s ? this.s.files : []).filter((f) => f.original === false).map((f) => f.id));
      if ([...plan.labArchives, ...plan.archiveOnly].some((d) => noOriginal.has(d.fileId))) fail('P3', 'an original or archive planned for a file with none');
      // The same bytes picked from Files too may be archived.
      const pickedFiles = 'files' in this.s ? this.s.files : [];
      const withOriginal = new Set(pickedFiles.filter((f) => !noOriginal.has(f.id)).map((f) => f.hash));
      const noOriginalHashes = new Set(pickedFiles.filter((f) => noOriginal.has(f.id) && !withOriginal.has(f.hash)).map((f) => f.hash));
      const newDocs = file.documents.filter((d) => !atCommit.documents.some((b) => b.id === d.id));
      if (newDocs.some((d) => noOriginalHashes.has(d.contentHash ?? null) && (d.fileRef || d.metadata?.labArchive === true))) fail('P3', 'a file with no original wrote an original or a lab archive row');
      const unstoredPlanned = this.setup.cloud && [...plan.documents, ...plan.labArchives, ...plan.archiveOnly].some((d) => this.setup.failWrites.includes(d.fileId) && !noOriginal.has(d.fileId));
      if (unstoredPlanned !== outcome.unstored > 0) fail('P3', `unstored ${outcome.unstored}, a refused original planned: ${unstoredPlanned}`);
    }
    const quiet = seen?.record === atSave && atSave === atCommit;
    const again = await uploadSave(this.s, file, NOW, this.setup.cloud, io(this.setup.cloud, this.setup.failWrites));
    if (!again.ok && (quiet || again.reason !== 'not-ready')) fail('L6', `repeat Save refused: ${again.message}`);
    if (again.ok && quiet) {
      const repeat = again.commit(file);
      // Retry an unstored original on its hash-only row. Never add a new value or file.
      const liveHashes = (f: RoadmapFile) => JSON.stringify([...new Set(f.documents.filter((d) => !d.deleted).map((d) => d.contentHash))].sort());
      const clean = repeat.file === file || (outcome.unstored > 0 && liveHashes(repeat.file) === liveHashes(file) && rowsOf(repeat.file).length === rowsOf(file).length);
      if (!clean || repeat.outcome.values || repeat.outcome.documents) fail('P5', `a repeat Save wrote ${JSON.stringify(repeat.outcome)}`);
      if (repeat.file !== file) this.note('repeatRefilesUnstored');
    }
    this.record = file;
    this.s = transition(this.s, { type: 'saved', run: this.s.run, attempt: (this.s as { attempt: number }).attempt, outcome }).state;
    if (this.s.phase !== 'done') fail('P3', 'saved but not done');
    const doneReview = uploadReview(this.s, file, NOW);
    const done = uploadView(this.s, file, NOW, doneReview, this.setup.cloud);
    checkText(done);
    checkSaveBar(this.s, doneReview, done, uploadListPage(this.s, file, NOW, doneReview, this.setup.cloud), fail);
    const keptOnly = outcome.archived > 0 && !outcome.values && !outcome.documents;
    if (done.done?.line !== (keptOnly ? UPLOAD_TEXT.archivedLine(outcome.archived) : UPLOAD_TEXT.savedLine(outcome.values, outcome.documents))) fail('P3', 'done line');
    if (done.done?.archived !== (outcome.archived && !keptOnly ? UPLOAD_TEXT.archivedLine(outcome.archived) : null)) fail('P3', 'done kept line');
    const lines = [...(outcome.skippedValues ? [UPLOAD_TEXT.skippedLine(outcome.skippedValues, false)] : []), ...(outcome.skippedLabValues ? [UPLOAD_TEXT.skippedLine(outcome.skippedLabValues, true)] : [])];
    if (JSON.stringify(done.done?.skipped) !== JSON.stringify(lines)) fail('P3', `done skipped lines ${JSON.stringify(done.done?.skipped)}`);
    if (!!done.done?.unstored !== outcome.unstored > 0) fail('P3', 'unstored line');
    if (!!done.done?.notSaved.length !== !!outcome.refused?.length) fail('P3', `done not-saved lines ${JSON.stringify(done.done?.notSaved)}`);
  }
}
