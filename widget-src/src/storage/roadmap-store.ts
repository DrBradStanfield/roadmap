import { saveRecordMedication } from '@roadmap/health-core/record-writes';
import type { RecordMedicationSave } from '@roadmap/health-core/record-medication-form';
// The record written here goes only to the user's own cloud or localStorage, never to our server.
import { removeValues } from '@roadmap/health-core/record-remove';
import { moveRefusal } from '@roadmap/health-core/move-test-view';
import { type AddLabValueRequest, type AddLabValueResult, addLabValue as addRecordLabValue, placeMeasurement, type MoveKeep, type MoveRejection, type MovePlan, correctValue as correctRecordValue, moveBloodTest as moveRecordBloodTest, planBloodTestMove } from '@roadmap/health-core/record-edits';
import { bulkAppendValues } from '@roadmap/health-core/record-edits-bulk';
import { LiveRefresh } from '@roadmap/health-core/live-refresh';
import { RecordSession, saveRecordInto, type EraseResult, type EraseSteps } from '@roadmap/health-core/record-session';
import { documentView, writtenLabRows } from '@roadmap/health-core/document-save';
import { setReminderRow, setScreening, type ReminderRowFields, stampProfile, upsertMedication, upsertSupplement } from '@roadmap/health-core/state-edits';
import { screenReader } from './record-screen';
import { computeReminderSchedule, type ReminderScheduleItem } from '@roadmap/health-core/reminder-schedule';
import { diffInputsToMeasurements, measurementsToInputs, PREFILL_FIELDS, type ApiMeasurement, type ApiMedication } from '@roadmap/health-core/mappings';
import { fileProfileToApi, fileScreeningRows } from '@roadmap/health-core/file-inputs';
import { planCurrentRows } from '@roadmap/health-core/day-readings';
import { localDay } from '@roadmap/health-core/merge';
import type { FileDocument, FileReminderOptIn, FileSupplement, RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { type HealthInputs, isAlcoholAnswer } from '@roadmap/health-core/types';
import type { LpaUnit } from '@roadmap/health-core/units';
import { isCoreRow, currentValueRows } from '@roadmap/health-core/blood-tests';
import { whtrSeries, type WhtrPoint } from '@roadmap/health-core/plan-series';
import { isReadableRow, readableView } from '@roadmap/health-core/readable-rows';
import { ROADMAP_DOC } from '@roadmap/health-core/roadmap-doc';
import type { StorageAdapter } from '@roadmap/health-core/adapter';

export interface DerivedSeries { whtr: WhtrPoint[] }
import type { RecordHost } from '@roadmap/health-core/record-host';
import { ensureIsoDatetime } from '../lib/recordedAt';
import { cloudProof, type CloudProof } from './cloud-proof';
import { webRecordHost } from './web-record-host';
import { saveUploadThrough, type UploadEngine, type UploadSaveAnswer, type WebSaving, type WebUploadIO } from './upload-save-store';
import type { ScreeningPerson } from '@roadmap/health-core/upload-screening';

export { ROADMAP_DOC };

export { PENDING_MIRROR_KEY, SYNC_PENDING_EVENT, SAVE_STATUS_EVENT, REMOTE_CHANGED_EVENT, markSyncPending, beginRoadmapLogOff, isSyncPending } from './web-record-host';
export { ERASE_UNREACHABLE } from '@roadmap/health-core/record-session';

import type { AddMeasurementResult, ApiLabValue, ApiSupplement, BulkSaveResult, LatestMeasurementsResult } from '../lib/api-types';
import type { BirthRefusal, CorrectStatus, MoveOutcome, ProfileRangeRefusal, ProfileSave, BulkMeasurementInput } from './store-value-saves';
import { applyProfileChanges, valueView } from './store-value-saves';
import { tapReads, writeMovedRecord, type BloodTableReport } from './store-open-migration';
export type { BirthRefusal, CorrectStatus, MoveOutcome, ProfileRangeRefusal, ProfileSave, BulkMeasurementInput } from './store-value-saves';
export type { BloodTableReport } from './store-open-migration';

function activeOnly<T extends { status: string }>(rows: T[]): T[] {
  return rows.filter((r) => r.status === 'active');
}

export class RoadmapStore {
  // Shared read-only result for the local day.
  readonly recordScreen = screenReader(() => this.session);
  private constructor(
    private readonly session: RecordSession,
    private readonly host: RecordHost,
  ) {}

  static async create(adapter: StorageAdapter, cloudUnreachable = false): Promise<RoadmapStore> {
    const host = webRecordHost(adapter);
    let stored: unknown = null;
    let read: unknown = null;
    const session = await RecordSession.open({ ...host, store: tapReads(host.store, (body) => { stored = body; }, (body) => { read = body; }) }, { cloudUnreachable });
    const store = new RoadmapStore(session, host);
    store.cloudProof = cloudProof(session, host, () => read, () => store.chatEraseFailed);
    store.bloodTablesUnified = store.writeMovedRecord(stored);
    return store;
  }

  /** Asked before a log-off (US-09 AC89). */
  cloudProof!: CloudProof;
  private chatEraseFailed = false; // this page's last erase; in memory only

  /** Resolves after the blood-test migration save. Null if nothing moved or the write failed. */
  bloodTablesUnified: Promise<BloodTableReport | null> = Promise.resolve(null);

  private writeMovedRecord(stored: unknown): Promise<BloodTableReport | null> {
    return writeMovedRecord(this.session, stored);
  }

  /** Treat the working copy as read-only. Make changes through session.edit. */
  get file(): RoadmapFile {
    return this.session.file;
  }

  /** Edit `file` to preserve unreadable rows and profile fields omitted from this view. */
  private get readable() {
    return readableView(this.session.file);
  }

  private get view(): RoadmapFile {
    return this.readable.file;
  }

  get unreadableCount(): number {
    return this.readable.count;
  }

  /** Offer no Undo for chat changes over unreadable rows.
   *  `answered` excludes 'not_yet' when checking the escalation answer. */
  holdsUnreadableMedication(key: string, answered = false): boolean {
    return this.file.medications.some((m) => m.medicationKey === key && !isReadableRow('medications', m) && !(answered && m.drugName === 'not_yet'));
  }

  get backendId() { return this.session.backendId; }
  get saveStatus() { return this.session.saveStatus; }
  get retryCanHelp() { return this.session.retryCanHelp; }
  get eraseHeld() { return this.session.eraseHeld; }

  get eraseIdentity(): string {
    return this.session.eraseIdentity;
  }

  showErase(identity: string): void {
    this.session.showErase(identity);
  }
  // A write without its own stamp uses the erase the page shows.
  get shownErase(): string {
    return this.session.shownErase;
  }
  /** Pass the erase the page showed when the write was requested.
   *  Refusals return an error answer, never throw. */
  refuses(erase: string): boolean {
    return this.session.refuses(erase);
  }

  loadLatestMeasurements(): LatestMeasurementsResult {
    const measurements = this.loadAllHistory();
    const allInputs = measurementsToInputs(measurements, fileProfileToApi(this.view.profile));

    const inputs: Partial<HealthInputs> = {};
    for (const field of PREFILL_FIELDS) {
      if (allInputs[field] !== undefined) (inputs as Record<string, unknown>)[field] = allInputs[field];
    }
    if (allInputs.unitSystem !== undefined) inputs.unitSystem = allInputs.unitSystem;

    return {
      inputs,
      history: measurements,
      previousMeasurements: planCurrentRows(measurements),
      medications: this.view.medications as ApiMedication[],
      screenings: fileScreeningRows(this.view.screenings, this.view.screeningHistory),
      supplements: this.view.supplements as ApiSupplement[],
      reminderPreferences: this.view.reminderPreferences.map((p) => ({
        reminderCategory: p.category,
        enabled: p.enabled,
      })),
      documents: this.liveDocuments().map(documentView),
    };
  }

  // Core blood tests use their key as metricType. Never show them again as extra labs.
  loadAllHistory(): ApiMeasurement[] {
    return currentValueRows(this.view).map(valueView);
  }

  loadLabValues(): ApiLabValue[] {
    return activeOnly(this.view.labValues).filter((row) => !isCoreRow(row)) as ApiLabValue[];
  }

  // Use the height on screen even before its save lands.
  loadDerivedSeries(shown: Pick<RoadmapFile['profile'], 'heightCm'>): DerivedSeries {
    const file = { ...this.view, profile: { ...this.view.profile, ...shown } };
    return { whtr: whtrSeries(file) };
  }

  // Keep the deleted-document filter here for all readers.
  private liveDocuments(): FileDocument[] {
    return this.view.documents.filter((d) => !d.deleted);
  }

  addMeasurement(metricType: string, value: number, recordedAt: string | undefined, erase: string): AddMeasurementResult {
    if (this.refuses(erase)) return { status: 'error' };
    // Default to today in the user's timezone at day granularity.
    // UTC can shift an entry to a different day from the picked date.
    const now = new Date();
    const when = recordedAt ?? ensureIsoDatetime(localDay(now));
    const result = placeMeasurement(this.file, { metricType, value, recordedAt: when, now: now.toISOString() });
    if (!result.ok && result.reason === 'invalid-date') return { status: 'error' };
    if (!result.ok && result.reason === 'future-date') return { status: 'future' };
    if (!result.ok) return { status: result.reason === 'slot-occupied' ? 'duplicate' : 'invalid' };
    this.session.edit(() => result.file, erase);
    return { status: 'inserted', row: valueView(result.row) };
  }

  // `newValue` must be in the row's stored unit (SI for a core metric).
  // Append on the same day with correctsId and flip the old row to entered-in-error.
  correctValue(id: string, newValue: number, erase: string): CorrectStatus {
    // Only a running erase refuses the record's own stamp, even after the copy swaps.
    if (this.refuses(erase)) return this.refuses(this.eraseIdentity) ? 'erasing' : 'erased';
    const result = correctRecordValue(this.file, { id, newValue, now: new Date().toISOString() });
    if (!result.ok) {
      if (result.reason === 'not-found' || result.reason === 'not-active') return 'changed';
      return result.reason === 'invalid-value' ? { refused: result.message } : 'invalid';
    }
    this.session.edit(() => result.file, erase);
    return 'ok';
  }

  removeValues(ids: readonly string[], erase: string) {
    if (this.refuses(erase)) return 'record-changed';
    const result = removeValues(this.file, ids, new Date().toISOString());
    if (!result.ok) return result.reason;
    this.session.edit(() => result.file, erase);
    return 'ok';
  }

  previewMove(from: string, to: string): MovePlan | MoveRejection {
    return planBloodTestMove(this.file, from, to, { now: new Date().toISOString() });
  }

  // `expectedIds` are the rows shown at confirmation. `keep` answers each clash.
  moveBloodTest(from: string, to: string, expectedIds: string[], keep: MoveKeep, erase: string): MoveOutcome {
    if (this.refuses(erase)) return { status: 'error' };
    const result = moveRecordBloodTest(this.file, { from, to, expectedIds, keep, now: new Date().toISOString() });
    if (!result.ok) return moveRefusal(result);
    this.session.edit(() => result.file, erase);
    return { status: 'ok' };
  }

  // On birthRefused, replace the form's birth month and year with the record's pair.
  saveChangedMeasurements(current: Partial<HealthInputs>, previous: Partial<HealthInputs>, erase: string): ProfileSave {
    if (this.refuses(erase)) return { ok: false };
    const refused: ProfileRangeRefusal = {};
    const birthRefused = this.applyProfileChanges(current, previous, erase, refused);
    const added: ApiMeasurement[] = [];
    for (const { metricType, value } of diffInputsToMeasurements(current, previous)) {
      const result = this.addMeasurement(metricType, value, undefined, erase);
      if (result.status === 'inserted') added.push(result.row);
    }
    return { ok: true, birthRefused, added, ...(Object.keys(refused).length > 0 ? { refused } : {}) };
  }

  saveMedicine(save: RecordMedicationSave, erase: string): boolean {
    if (this.refuses(erase)) return false;
    const { file } = saveRecordMedication(this.file, save, new Date().toISOString());
    if (file === this.file) return true;
    return this.session.edit(() => file, erase);
  }

  // Save medication state and history in one atomic edit.
  saveMedication(medicationKey: string, drugName: string, doseValue: number | null = null, doseUnit: string | null = null, erase: string): boolean {
    if (this.refuses(erase)) return false;
    const save = { medicationKey, drugName, doseValue, doseUnit };
    return this.session.edit((file) => upsertMedication(file, save, new Date().toISOString()).file, erase);
  }

  saveSupplement(supplementKey: string, supplementName: string, doseValue: number | null = null, doseUnit: string | null = null, status = 'active', startedAt: string | undefined, erase: string): boolean {
    if (this.refuses(erase)) return false;
    const save = { supplementKey, supplementName, doseValue, doseUnit, status: status as FileSupplement['status'], startedAt };
    return this.session.edit((file) => upsertSupplement(file, save, new Date().toISOString()).file, erase);
  }

  deleteSupplementApi(supplementKey: string, erase: string): boolean {
    // Stamp the stop so it survives a merge with an older copy.
    // Stopping an already stopped supplement must not append another history row.
    const s = this.file.supplements.find((x) => x.supplementKey === supplementKey);
    return s ? this.saveSupplement(s.supplementKey, s.supplementName, s.doseValue, s.doseUnit, 'stopped', s.startedAt, erase) : !this.refuses(erase);
  }

  // A blank or unreadable number is stored as null.
  saveScreening(screeningKey: string, value: string, erase: string): boolean {
    if (this.refuses(erase)) return false;
    return this.session.edit((file) => setScreening(file, screeningKey, value, new Date().toISOString()), erase);
  }

  // Replace only while correctsId still holds the slot. Skip other taken slots to avoid two active values.
  bulkSaveMeasurements(measurements: BulkMeasurementInput[], erase: string): BulkSaveResult {
    if (this.refuses(erase)) return { saved: [], skippedDuplicates: 0, errorCount: measurements.length, refused: [] };
    const result = bulkAppendValues(this.file, measurements.map((m) => ({ kind: 'measurement' as const, ...m })), new Date().toISOString());
    if (result.saved.length) this.session.edit(() => result.file, erase);
    // The caller must show refused values. Retrying cannot change them.
    return { saved: result.saved.map(valueView), skippedDuplicates: result.skippedDuplicates, errorCount: 0, refused: result.measurementRefusals, futureRows: result.futureRows.size, labRows: writtenLabRows(result) };
  }

  /** Returns null when this copy refuses the write. */
  addLabValue(input: AddLabValueRequest, erase: string): AddLabValueResult | null {
    if (this.refuses(erase)) return null;
    const result = addRecordLabValue(this.file, input, new Date().toISOString());
    if (result.ok) this.session.edit(() => result.file, erase);
    return result;
  }

  // Save all reviewed rows in one edit.
  saveUpload(engine: UploadEngine, s: WebSaving, now: string, cloudConnected: boolean, io: WebUploadIO, person?: ScreeningPerson): Promise<UploadSaveAnswer> {
    return saveUploadThrough(this.session, { write: (ref, blob) => this.host.store.writeDocument(ref, blob), backend: this.host.store.id }, engine, s, now, cloudConnected, io, person);
  }

  async readDocumentFile(fileRef: string, contentHash?: string | null): Promise<Blob> {
    return this.host.store.readDocument(fileRef, undefined, contentHash);
  }

  deleteDocument(documentId: string, erase: string): boolean {
    const doc = this.file.documents.find((d) => d.id === documentId);
    if (!doc || doc.deleted || this.refuses(erase)) return false;
    // Tombstone, never splice. A union merge restores removed rows from other copies.
    // This leaves any stored blob in the user's cloud.
    return this.session.edit(() => void (doc.deleted = true), erase);
  }

  getPrefillInputs(): Partial<HealthInputs> {
    const p = this.view.profile;
    const out: Partial<HealthInputs> = {};
    for (const field of PREFILL_FIELDS) {
      const v = (p as unknown as Record<string, unknown>)[field];
      if (v != null) (out as Record<string, unknown>)[field] = v;
    }
    // A hand-edited file can hold any alcohol value. Only valid answers may reach the form.
    if (!isAlcoholAnswer(out.alcohol)) delete out.alcohol;
    if (p.unitSystem !== undefined) out.unitSystem = p.unitSystem;
    return out;
  }

  setInbox(inbox: boolean, erase: string): boolean {
    return this.session.edit(file => stampProfile(file, { inbox }, new Date().toISOString()), erase);
  }

  getReportEmailCaptured(): boolean {
    return this.view.profile.reportEmailCaptured ?? false;
  }

  // The Shopify email-capture flag can only be set to true.
  markReportEmailCaptured(erase: string): boolean {
    if (this.file.profile.reportEmailCaptured) return true;
    return this.session.edit((file) => stampProfile(file, { reportEmailCaptured: true }, new Date().toISOString()), erase);
  }

  getLpaUnit(): unknown {
    return this.view.profile.lpaUnit;
  }

  setLpaUnit(unit: LpaUnit, erase: string): boolean {
    if (this.file.profile.lpaUnit === unit) return true;
    return this.session.edit((file) => stampProfile(file, { lpaUnit: unit }, new Date().toISOString()), erase);
  }

  landedReminder() {
    return this.session.landedOptIn;
  }

  getReminderOptIn(): FileReminderOptIn | undefined {
    return this.file.reminderOptIn;
  }

  // Opt-ins seen so far while the erase reads the record.
  eraseObserved(): FileReminderOptIn | undefined {
    return this.session.eraseSeen?.optIn;
  }

  // Keep one row per token and preserve every other token's row.
  setReminderRows(rows: ReminderRowFields[], erase: string): boolean {
    const now = new Date().toISOString();
    return this.session.edit((file) => rows.reduce((next, row) => setReminderRow(next, row, now), file), erase);
  }

  // The server receives the upcoming reminder schedule.
  computeReminderScheduleNow(): ReminderScheduleItem[] {
    return computeReminderSchedule(this.view, new Date());
  }

  // Read the stored record before server teardown and chat tombstones. Erase the record last.
  // A refused erase must run neither teardown nor chat deletion.
  async deleteAllData(steps: EraseSteps = {}): Promise<EraseResult & { chatErased: boolean }> {
    let asked = false; // an erase refused first never reaches the chat
    const { chat } = steps;
    const result = await this.session.deleteAllData({ ...steps, chat: chat && (() => { asked = true; return chat(); }) });
    if (asked) this.chatEraseFailed = !result.chatErased;
    return result;
  }

  /** Flush pending changes before navigation. */
  flush(): Promise<void> {
    return this.session.flush();
  }

  /** Merge even unsaved changes into the device copy before switching clouds.
   *  If connecting fails, later successful saves reach only the old cloud. */
  async copyToDevice(): Promise<void> {
    if (this.host.tier !== 'cloud') return;
    const ctx = { deviceId: this.host.deviceId(), now: new Date(this.host.clock.now()).toISOString() };
    await saveRecordInto(this.host.mirror.adapter, this.file, ctx);
  }

  refreshSaved(): Promise<boolean> {
    return this.session.refreshSaved();
  }

  refreshFromRemote(): Promise<boolean> {
    return this.session.refreshFromRemote();
  }

  startLiveRefresh(): () => void {
    const isVisible = () => document.visibilityState !== 'hidden';
    const live = new LiveRefresh(this.session, this.host, { reread: () => this.refreshFromRemote(), isVisible });
    const check = () => (isVisible() ? live.visible() : live.hidden());
    const signals: Array<[EventTarget, string, () => void]> = [[document, 'visibilitychange', check], [window, 'focus', check], [window, 'online', () => live.online()]];
    for (const [target, name, run] of signals) target.addEventListener(name, run);
    live.start();
    return () => {
      live.stop();
      for (const [target, name, run] of signals) target.removeEventListener(name, run);
    };
  }

  // Spare originals that outlive this erase. A failed clear must never stop the page reset.
  clearOffFileData(): void {
    this.session.tryClear();
  }

  /** Last-ditch save for tab close and hide. */
  flushSync(): void {
    this.session.flushSync();
  }

  private applyProfileChanges(current: Partial<HealthInputs>, previous: Partial<HealthInputs>, erase: string, outOfRange: ProfileRangeRefusal = {}): BirthRefusal | null {
    return applyProfileChanges(this.session, current, previous, erase, outOfRange);
  }
}

