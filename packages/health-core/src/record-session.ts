/**
 * Shared by the web widget and iPhone app. Keep DOM and Node dependencies
 * out of the session (engine-portability.test.ts).
 */
import { ROADMAP_FILE_NAME, StorageError } from './adapter';
import { eraseIdentityOf } from './erase-identity';
import { mergeWithCloud } from './merge-device-readings';
import { SchemaTooNewError } from './migrate';
import { announce, clearOffFile, laterChange, liftMissed, reportSaveFailure, tellSaveStatus, type DeviceMirror, type SaveReportKey, type RecordHost, type RemoteChange, type SaveTold, type SyncStorage } from './record-host';
import { contentOf, visibleContentOf } from './record-session-content';
import { deleteAllDataSession, ERASE_BUSY, eraseSession, observeEraseRead, replaceUnreadableSession, type EraseResult, type EraseSteps } from './record-session-erase';
import { coveredCopySession, deviceCopyHoldsErase, deviceCopyRevision, landedOf, mirrorNowSession, saveRecordInto, releaseErasedCopySession, releaseMarkerSession } from './record-session-mirror';
import { refreshDue, type RefreshReason } from './refresh-pause';
import { recordSync, ROADMAP_DOC } from './roadmap-doc';
import { changesOf, classifySaveFailure, eraseHeld, retryHeld, retryOwed, SAVE_START, savePaused, saveStatus, transition, unsaved, writePending, writtenNowhere, type SaveEvent, type SaveState, type SaveStatus } from './save-state';
import type { HeldCause } from './erase-held';
import type { RoadmapFile } from './roadmap-file';
import type { SyncContext, SyncManager } from './sync-manager';
import { mayHaveLanded } from './write-refusal';

export { eraseIdentityOf } from './erase-identity';

export const PERSIST_DEBOUNCE_MS = 800;

/** Poll only without adapter watch support. Focus and visibility changes catch missed signals (US-34). */
export const REMOTE_POLL_MS = 60_000;
export { REMOTE_THROTTLE_MS } from './refresh-pause'; // Sync now bypasses the automatic refresh pause.

export { ERASE_BUSY, ERASE_STALE_TAB, ERASE_UNREACHABLE, type EraseReason, type EraseResult, type EraseSteps } from './record-session-erase';

const SAVE_FAILED = 'Cloud sync failed — your latest changes are still on this device.';

export { saveRecordInto } from './record-session-mirror';

/** Edits take effect immediately. Saves are debounced and serialized. */
export class RecordSession {
  private working!: RoadmapFile;
  private version = 0;
  /** Every replacement (including merge and erase) and every in-place edit invalidates readers. */
  get recordRevision(): number { return this.version; }
  /** @internal */ get current(): RoadmapFile { return this.working; }
  set current(file: RoadmapFile) { this.working = file; this.version++; }
  /** @internal Erase teardown and opt-in writes need the identity, epoch and opt-in
   * read back from cloud verification or the device merge (US-11 AC15). */
  landedOptIn: ReturnType<typeof landedOf> | undefined;
  /** @internal Track opt-in rows from erase start through its final save. */ eraseSeen: { optIn: RoadmapFile['reminderOptIn'] } | null = null;
  /** Every read during erase must contribute to opt-in tracking. */ private observeEraseRead = (file: RoadmapFile, local = this.current): void => {
    if (this.mode.mode === 'erasing') observeEraseRead(this, file, this.mode.phase === 'writing', local);
  };
  /** Only dispatch changes mode. Keep running in step with saving mode. */
  private mode: SaveState = SAVE_START;
  private told: SaveTold = { status: saveStatus(SAVE_START), retry: false, eraseHeld: null }; // as last told to the host
  private persistTimer: unknown = null;
  private running: Promise<boolean> | null = null;
  /** A cloud save excludes a skipped mirror. Keep its marker for retry after a schema update. */
  private mirrorSkipped = false;
  private lastRefresh = 0;
  private lastReport: SaveReportKey | null = null; // Deduplicate failures until a save lands (US-09 AC58).
  private saveLanded(): void { this.lastReport = null; }
  /** Only revisions incorporated into this session count. Never use a verification read (US-34 AC6). */
  /** @internal */ revisionSeen: string | null = null;
  /** An erase may remove only the device copy this cloud page last saw or wrote.
   * Never remove another page's newer copy. Undefined without synchronous access (US-06 AC13). */
  /** @internal */ deviceCopySeen: string | null | undefined;
  /** The erase the page shows (`showErase`); null until a page says, and
   *  then no write is checked against it. */
  private shown: string | null = null;
  /** Pass the latest save warning to the erase caller. */
  /** @internal */ saveWarning: string | undefined;
  private clearReportedFor = ''; // the erase whose failed clear was reported
  private readonly heldInCloud = new Set<string>();
  private readonly merge: typeof ROADMAP_DOC.merge = (local, stored, ctx) => (this.host.tier === 'cloud' ? mergeWithCloud(local, stored, ctx, this.heldInCloud) : ROADMAP_DOC.merge(local, stored, ctx));

  private constructor(
    /** @internal */ readonly host: RecordHost,
    private readonly deviceId: string,
    /** @internal */ readonly sync: SyncManager<RoadmapFile>,
    /** Device fallback while the chosen cloud is unreachable must refuse erasure (US-09 AC13, AC23). */
    /** @internal */ readonly cloudUnreachable: boolean,
  ) {}

  static async open(host: RecordHost, { cloudUnreachable = false } = {}): Promise<RecordSession> {
    const deviceId = host.deviceId();
    const sync = recordSync(host.store, deviceId, () => new Date(host.clock.now()).toISOString()); // A session spans many writes. Sample the clock for each.
    const session = new RecordSession(host, deviceId, sync, cloudUnreachable);
    session.revisionSeen = host.sync?.revision(ROADMAP_FILE_NAME) ?? null; // Capture both revisions before loading.
    session.deviceCopySeen = deviceCopyRevision(host);
    session.current = session.deviceClosed() ? ROADMAP_DOC.migrate(null, session.ctx()) : await sync.load();
    for (const row of session.current.measurements) session.heldInCloud.add(row.id); // The opening read counts as read (US-25 AC13j).
    const mirror = host.tier === 'cloud' ? host.mirror : null;
    if (mirror) {
      mirror.opened();
      // Apply the same pre-erase copy safeguards on initial load.
      session.releaseErasedCopy(mirror, true);
    }
    // Recover failed cloud saves and device writes missed during connection.
    // Only merge this page's copy. Keep the marker until the cloud save lands.
    if (mirror && session.mirrorOurs(mirror) && (liftMissed(mirror, session.deviceCopySeen) || mirror.pending.get())) {
      // An unreadable mirror must never block cloud access. Fallback rows at epoch zero
      // survive a cloud erase because it never listed them.
      try {
        const ctx = session.ctx();
        const { body } = await mirror.adapter.read(ROADMAP_FILE_NAME);
        if (body != null && session.mirrorOurs(mirror)) { // Log-off can occur during the read (US-09 AC2c).
          session.current = session.merge(ROADMAP_DOC.migrate(body, ctx), session.current, ctx);
          session.dispatch({ type: 'edited' });
        } else if (session.mirrorOurs(mirror)) {
          mirror.pending.clear(); // stale marker, nothing mirrored
        }
      } catch (error) {
        if (error instanceof SchemaTooNewError) {
          session.mirrorSkipped = true;
        } else if (session.mirrorOurs(mirror)) {
          // Mirror writes must read before merging, so they cannot replace corrupt bytes.
          // Leave the bytes intact but avoid a permanent waiting-to-sync notice.
          mirror.pending.clear();
        }
      }
    }
    host.adoptLegacyOffFile?.(session.eraseIdentity);
    session.tryClear();
    return session;
  }

  /** The working copy. Change it only through `edit`. */
  get file(): RoadmapFile {
    return this.current;
  }

  get backendId() {
    return this.sync.backendId;
  }

  /** Start of the last refresh in epoch milliseconds. */
  get lastRefreshAt(): number {
    return this.lastRefresh;
  }

  get saveStatus(): SaveStatus { return saveStatus(this.mode); }
  /** @internal Expose only the mode name to erase logic. */ get saveMode(): SaveState['mode'] { return this.mode.mode; }
  /** @internal The failed pass reached neither storage nor a device copy. */ get writtenNowhere(): boolean { return writtenNowhere(this.mode); }
  /** Cloud retries require continuing permission to save (US-09 AC30). */
  get retryDue(): boolean { return this.host.tier === 'cloud' && retryOwed(this.mode) && !this.host.mirror.writesStopped(); }
  get retryCanHelp(): boolean { return this.mode.mode === 'failed' && !!this.mode.retryCanHelp && this.retryDue; }
  /** An unreadable Drive copy blocks a save whose erase is missing from readable copies (US-10 AC23). */
  get eraseHeld(): HeldCause | null { return eraseHeld(this.mode); }
  /** LiveRefresh awaits the entire save. Null means no retry is due. */
  retry(): Promise<boolean> | null {
    if (retryHeld(this.mode) && this.host.tier === 'cloud' && !this.host.mirror.writesStopped()) this.dispatch({ type: 'save' });
    return this.retryDue ? this.persist() : null;
  }

  get seenRevision(): string | null { return this.revisionSeen; }

  get eraseIdentity(): string { return eraseIdentityOf(this.current); }

  /** Default identity for writes without their own stamp. */
  showErase(identity: string): void {
    this.shown = identity;
  }
  get shownErase(): string {
    return this.shown ?? this.eraseIdentity;
  }

  /** Every write must capture the displayed erase when requested, including when arming a timer.
   * From erase confirmation onward, stale edits could restore pre-erase data. Callers must
   * return their error result on refusal without throwing (US-16 AC2a). */
  refuses(erase: string, account?: string): boolean {
    return this.mode.mode === 'erasing' || erase !== this.eraseIdentity || (account !== undefined && account !== this.host.account?.());
  }

  /** Mutate in place or return a replacement. Refusal leaves the file untouched. */
  edit(change: (file: RoadmapFile) => RoadmapFile | void, erase: string, account?: string): boolean {
    if (this.refuses(erase, account)) return false;
    const next = change(this.current);
    if (next) this.current = next;
    else this.version++;
    this.dispatch({ type: 'edited' });
    return true;
  }

  erase(beforeErase?: () => Promise<void>): Promise<EraseResult> { return eraseSession(this, beforeErase); }
  /** Includes chat deletion (US-11 AC2). */
  deleteAllData(steps: EraseSteps = {}): Promise<EraseResult & { chatErased: boolean }> { return deleteAllDataSession(this, steps); }

  /** Force-persist any pending changes (call before navigation). Rejects at once while an erase holds them (US-11 AC7a). */
  async flush(): Promise<void> {
    if (await this.persist()) return;
    if (savePaused(this.mode)) throw new Error(ERASE_BUSY);
    const state = this.mode.mode === 'erasing' ? this.mode.under : this.mode;
    if (state.mode === 'failed' && state.landed && state.mirrored) throw Object.assign(new Error(SAVE_FAILED), { cause: 'unconfirmed-mirrored' });
    throw new Error(SAVE_FAILED);
  }

  /** A stale read could compete with a pending local write. A missing file contributes
   * nothing to the merge (US-10 AC6). Never write it back during refresh. */
  async refreshFromRemote(reason: RefreshReason = 'automatic'): Promise<boolean> {
    if (writePending(this.mode) || this.deviceClosed()) return false;
    const at = this.host.clock.now();
    if (!refreshDue(reason, at, this.lastRefresh)) return false;
    this.lastRefresh = at;

    const before = contentOf(this.current);
    // A save can start and finish during the read, leaving writePending false again.
    const local = this.current;
    // Sampling before the read can cost an extra refresh but cannot miss a write.
    const revision = this.host.sync?.revision(ROADMAP_DOC.fileName) ?? null;
    const merged = this.merge(local, await this.sync.load(), this.ctx());
    // Every merge advances the clock. Comparing versions would invent a change on every poll.
    if (contentOf(merged) === before) {
      this.revisionSeen = revision;
      this.tryClear();
      return false;
    }
    // Adopting a merge based on a replaced copy would lose intervening edits.
    if (this.current !== local) return false;
    this.revisionSeen = revision;
    // Adopt clock-only changes silently. The page counts visible changes after rendering.
    announce(this.host, this.adopt(merged));
    return true;
  }

  /** True once the file holds every edit made here, saved, and the cloud's newest. An edit made meanwhile is saved and the cloud read again. */
  async refreshSaved(): Promise<boolean> {
    for (let i = 0; i < 3; i++) {
      if (this.saveStatus !== 'saved') await this.flush();
      if (this.saveStatus !== 'saved') return false;
      await this.refreshFromRemote('pressed');
      if (this.saveStatus === 'saved') return true;
    }
    return false;
  }

  /** On hide or close, even failed edits need protection (US-10 AC5). A synchronous
   * merge must land before return. Cloud pages need a device copy while the async save runs. */
  flushSync(): void {
    if (!unsaved(this.mode)) return;
    const store = this.host.sync;
    if (store && !this.deviceClosed()) {
      try {
        const ctx = this.ctx();
        const { body, version } = store.readSync(ROADMAP_DOC.fileName);
        const merged = ROADMAP_DOC.merge(this.current, ROADMAP_DOC.migrate(body, ctx), ctx);
        this.revisionSeen = store.writeSync(ROADMAP_DOC.fileName, merged, version).version;
        this.dispatch({ type: 'synced' });
        this.saveLanded();
        announce(this.host, this.adopt(merged));
        return;
      } catch {
        // The async save can merge a concurrent write or report persistent failures
        // such as a newer schema, unreadable bytes or a full disk.
      }
    } else if (this.host.tier === 'cloud') {
      this.mirrorNow(this.host.mirror);
    }
    void this.persist();
  }

  private mirrorNow(mirror: DeviceMirror): void { mirrorNowSession(this, mirror); }

  /** Only clear off-file health data older than this erase. */
  clearOffFileData(): void {
    clearOffFile(this.host, this.current, this.ctx(), this.shown);
  }

  /** Retry on load, refresh and erase. Report once per erase per session (US-11 AC6, AC7). */
  tryClear(): void {
    try { this.clearOffFileData(); } catch (error) {
      this.host.report(error, { op: 'clear-off-file', repeat: this.clearReportedFor === this.eraseIdentity });
      this.clearReportedFor = this.eraseIdentity;
    }
  }
  /** A closed device page must neither read nor write health files (US-09 AC2c). */
  private deviceClosed(): boolean { return this.host.tier === 'device' && this.host.deviceFilesOpen?.() === false; }
  /** Check live. After log-off or a cloud switch, this device file may belong to another tab (US-09 AC2). */
  /** @internal */ mirrorOurs(mirror: DeviceMirror): boolean { return !mirror.writesStopped() && mirror.stillChosen?.() !== false; }

  /** @internal */ replaceUnreadable(store: SyncStorage, revision: string | null): Promise<void> { return replaceUnreadableSession(this, store, revision); }

  /** @internal */ ctx(): SyncContext {
    return { deviceId: this.deviceId, now: new Date(this.host.clock.now()).toISOString() };
  }

  /** Announce only visible changes. Remote erases must clear off-file health data
   * but never the original of a document the merge keeps (US-11 AC1, US-09 AC20). */
  private adopt(merged: RoadmapFile): RemoteChange | null {
    const seen = visibleContentOf(this.current);
    // A different identity at the same epoch also counts.
    const erasedElsewhere = eraseIdentityOf(merged) !== this.eraseIdentity;
    // Adopt first so host edits target the merge and a failed clear cannot leave
    // stale data in memory or hide the erase from the page.
    this.current = merged;
    this.observeEraseRead(merged);
    this.tryClear();
    if (erasedElsewhere && this.host.tier === 'cloud' && !unsaved(this.mode)) this.releaseErasedCopy(this.host.mirror);
    return visibleContentOf(merged) === seen ? null : { erase: erasedElsewhere ? eraseIdentityOf(merged) : null };
  }

  private releaseErasedCopy(mirror: DeviceMirror, loaded = false): void { releaseErasedCopySession(this, mirror, loaded); }
  /** @internal */ coveredCopy(sync: SyncStorage, preErase = false): { version: string | null } | null { return coveredCopySession(this, sync, preErase); }

  /** Return the starting point of any requested save pass. */
  /** @internal */ dispatch(event: SaveEvent): number | null {
    const step = transition(this.mode, event);
    this.mode = step.state;
    let pass: number | null = null;
    for (const effect of step.effects) {
      if (effect.type === 'pass') { pass = effect.from; continue; }
      if (this.persistTimer !== null) this.host.timers.clear(this.persistTimer); // a host's timer id may be 0
      const fire = () => { this.persistTimer = null; void this.persist(); };
      this.persistTimer = effect.type === 'arm' ? this.host.timers.set(fire, PERSIST_DEBOUNCE_MS) : null;
    }
    this.told = tellSaveStatus(this.host, this.told, { status: saveStatus(this.mode), retry: this.retryCanHelp, eraseHeld: this.eraseHeld });
    return pass;
  }

  /**
   * Join the entire save. Only intervening edits require another pass. Empty
   * flushes and redundant timers must not advance the Lamport clock (US-10 AC5a).
   * A later failure must fail all waiters. Otherwise flush or erase could report
   * success before the write lands.
   * @returns false on failure already reported to the host, or while an erase holds a change.
   */
  private persist(): Promise<boolean> {
    if (this.running) {
      this.dispatch({ type: 'save' });
      return this.running;
    }
    const from = this.dispatch({ type: 'save' });
    if (from !== null) {
      const run: Promise<boolean> = this.saveLoop(from, () => this.running === run);
      this.running = run;
    }
    return this.running ?? Promise.resolve(!savePaused(this.mode));
  }

  /** adopt() can start a new save. Never release its claim. */
  private async saveLoop(pass: number | null, owns: () => boolean): Promise<boolean> {
    // Refresh skips pending writes and cannot rediscover changes already merged here.
    // Announce them or the screen stays stale until reload (US-34 AC1).
    let remoteFolded: RemoteChange | null = null;
    let paused = false; // an erase holds a change this save did not carry
    try {
      while (pass !== null) {
        // Refuse before reading closed files, but await rejection so running is set first.
        const result = await (this.deviceClosed() ? Promise.reject(new StorageError('Device files closed', undefined, undefined, undefined, 'writes-stopped', 'refused')) : this.sync.save(this.current, undefined, { everyCopy: this.mode.mode === 'erasing' && this.mode.phase === 'writing', observe: this.observeEraseRead, merge: this.merge }));
        if (this.host.tier === 'cloud' && result.verified) this.host.mirror.verified?.(result.verified.meta.eraseEpoch ?? 0);
        this.revisionSeen = result.version;
        if (result.warning) this.saveWarning = result.warning;
        const next = this.dispatch({ type: 'passLanded', from: pass });
        paused = savePaused(this.mode);
        // Release before adopt() or a listener can request a new save.
        if (next === null && owns()) this.running = null;
        if (next === null) this.saveLanded(); // Record success before adopt() or a listener can throw.
        // Preserve edits made during the await.
        remoteFolded = laterChange(remoteFolded, this.adopt(this.merge(this.current, result.file, this.ctx())));
        this.landedOptIn = landedOf(result.verified ?? result.file);
        pass = next;
      }
      announce(this.host, remoteFolded);
      if (this.host.tier === 'cloud' && !this.mirrorSkipped && !paused) releaseMarkerSession(this, this.host.mirror);
      return !paused;
    } catch (error) {
      // A post-save exception cannot undo the write. A newer save may already own the state.
      if (!owns()) {
        this.host.report(error, { op: 'after-save', repeat: false });
        return !paused;
      }
      this.dispatch({ type: 'passFailed', ...classifySaveFailure(error), ...(mayHaveLanded(error) ? { landed: true } : {}) });
      this.running = null;
      // An earlier successful pass may already have merged a remote change.
      announce(this.host, remoteFolded);
      if (this.deviceClosed() && error instanceof StorageError && error.reason === 'writes-stopped') return false; // Expected closure. Report other causes.
      // Always report cloud failures. A connected UI can conceal token refresh failures.
      // Mirror unsaved edits and mark them for recovery so closing the page cannot lose them
      // (US-09 AC4). Never overwrite another tab's record after a cloud switch.
      // Return false for flush. Throwing would leave background saves with unhandled rejections.
      const mirror = this.host.tier === 'cloud' ? this.host.mirror : null;
      if (mirror && this.mirrorOurs(mirror)) {
        mirror.pending.set();
        // Merge or risk destroying the only copy of guest data this session never loaded.
        // Advance meta.updatedAt before migration to avoid rewinding mutable timestamps
        // to the last sync. Preserve measurement and lab createdAt.
        const held = changesOf(this.mode); // Only credit changes included in this write.
        try {
          const ctx = this.ctx();
          if (ctx.now > this.current.meta.updatedAt) this.current.meta.updatedAt = ctx.now;
          const write = () => saveRecordInto(mirror.adapter, this.current, ctx, this.observeEraseRead);
          const landed = await write().catch(write); // Retry once for transient refusal.
          this.landedOptIn = landedOf(landed.verified ?? landed.file);
          this.dispatch({ type: 'mirrored', changes: held });
          this.deviceCopySeen = deviceCopyRevision(this.host);
        } catch {
          // Changes remain in memory alone unless the device already holds the replacement erase.
          if (this.mode.mode === 'erasing' && this.mode.phase === 'writing' && deviceCopyHoldsErase(this)) this.dispatch({ type: 'mirrored', changes: held });
        }
      }
      this.lastReport = reportSaveFailure(this.host, error, this.lastReport, this.host.store.id);
      return false;
    }
  }
}
