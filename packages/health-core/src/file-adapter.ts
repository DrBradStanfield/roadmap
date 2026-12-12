/**
 * A `StorageAdapter` over ONE local file: read the bytes, back the record up,
 * replace it atomically, and refuse a write whose precondition has moved. A
 * `.lock` sibling held across the whole check-backup-replace is what makes
 * that precondition mean anything against a second PROCESS.
 *
 * Node built-ins only, and nothing in the widget imports it: the browser
 * bundles never reach this module, so `node:fs` in health-core stays a
 * server/CLI fact.
 *
 * Two deliberate differences from a cloud adapter, both because the caller
 * pointed at a path rather than a folder:
 *  - the file NAME is the constructor's, not the argument's — one path, one
 *    document;
 *  - a missing file is an ERROR, not an empty read. Nobody asks a CLI to edit
 *    a record and means "create one wherever I mistyped".
 *
 * why: mcp-architecture.md §7
 */
import { chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { ConflictError, LANDED_HINT, ROADMAP_FILE_NAME, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from './adapter';
import { RecordShapeError } from './migrate';

/** How many `.bak-` siblings to keep beside the record. */
export const BACKUPS_KEPT = 3;

/** Contention timings. A paused writer never loses its lock because of age. */
const LOCK_RETRY_MS = 25;
const LOCK_WAIT_MS = 5_000;

/** Its own words: pre-erase copies left on disk are a privacy fact (US-11). */
const ERASE_STEP = 'prune copies from before the erase';

/**
 * The bytes on disk, as a value that changes whenever they do. A content hash
 * rather than mtime+size: two writes inside one millisecond that keep the file
 * the same length are indistinguishable by stat, and this guard is the only
 * thing standing between a second writer and a lost update.
 */
function stampOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** One leading byte order mark dropped, as `Response.text()` does for Dropbox and Drive; the version hashes the bytes on disk. */
const unmarked = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

/** The record's erase counter. Absent, or not a number, counts as never erased. */
function epochOf(body: unknown): number {
  const epoch = (body as { meta?: { eraseEpoch?: unknown } } | null)?.meta?.eraseEpoch;
  return typeof epoch === 'number' ? epoch : 0;
}

/**
 * Create `dest` and write `text` to it. `wx` refuses to open anything that
 * already exists, so a symlink planted at the name fails the write instead of
 * carrying the record's bytes to wherever it points; `fsync` is what makes the
 * rename that follows worth doing.
 */
function create(dest: string, text: string, mode: number): void {
  const fd = openSync(dest, 'wx', mode);
  try {
    // One `writeSync` may write only part of a large buffer, and the rest
    // would be lost silently — a truncated record renamed over a whole one.
    const bytes = Buffer.from(text, 'utf8');
    for (let done = 0; done < bytes.length; ) {
      done += writeSync(fd, bytes, done, bytes.length - done);
    }
    fchmodSync(fd, mode); // the open mode is filtered by the umask
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/**
 * The text of `file` if it is a regular file, else null. Opening a pipe waits
 * for a writer and a device can be read forever, so the open does not wait
 * (`O_NONBLOCK`) and the check and the read use that one descriptor: what is
 * put at the name between them is never read.
 */
function regularText(file: string): string | null {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null;
  } finally {
    closeSync(fd);
  }
}

/**
 * How old a lock file is, as one sentence a refusal can open with. Plain
 * words for the person deciding whether its writer is still alive.
 */
function lockAge(lockPath: string): string {
  const name = basename(lockPath);
  let ms = -1;
  try {
    ms = Date.now() - lstatSync(lockPath).mtimeMs;
  } catch {
    // Reported below, as for a clock that puts the lock in the future.
  }
  if (ms < 0) return `The age of the lock file ${name} is unknown.`;
  const units: Array<[string, number]> = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1_000]];
  let i = units.findIndex(([, size]) => ms >= size);
  if (i < 0) i = units.length - 1;
  let n = Math.round(ms / units[i][1]);
  // Rounding can reach the next unit up: 59.6 s is about 1 minute, not 60 seconds.
  if (i > 0 && n * units[i][1] >= units[i - 1][1]) n = Math.round(ms / units[--i][1]);
  return `The lock file ${name} is about ${n} ${units[i][0]}${n === 1 ? '' : 's'} old.`;
}

/** A failure this adapter met before the rename that replaces the record: nothing was changed, so refused (US-10 AC17). */
const refusal = (message: string, hint?: string): StorageError => new StorageError(message, hint, undefined, undefined, undefined, 'refused');

export class FileAdapter implements StorageAdapter {
  readonly id = 'file' as const;
  readonly label = 'Local file';

  /** The real file edits land on — symlinks resolved. */
  readonly path: string;

  /** The backup the last successful write left beside the record. */
  lastBackup = '';

  constructor(rawPath: string) {
    // Keeping the record as a symlink is legitimate. `renameSync` does not
    // follow one, so writing through the link would replace it with a regular
    // file and orphan the real record; resolve once and work on the target.
    let path = rawPath;
    try {
      path = realpathSync.native(rawPath);
    } catch {
      // No such file — `read` reports it in words.
    }
    this.path = path;
  }

  /**
   * One path, one document. Checked here rather than in the constructor so a
   * caller can still open a record-free tool (report_feedback) after typing a
   * path that turns out to be nonsense — which is exactly when they want it.
   */
  private only(fileName: string): void {
    if (fileName !== ROADMAP_FILE_NAME) {
      throw refusal(
        `The local file adapter holds ${ROADMAP_FILE_NAME}, not ${fileName}`,
        'Run this against the record file; other documents live in a cloud folder.',
      );
    }
    if (basename(this.path).includes('.bak-')) {
      throw refusal(
        `${basename(this.path)} is a backup, not the record`,
        'Edit the record itself — backups are rotated, so an edit here is pruned away.',
      );
    }
  }

  private bytes(): string {
    // A FIFO or a device node opens and then never ends. `readFileSync` would
    // hang forever on one, so what the path IS is checked before it is read.
    try {
      if (!statSync(this.path).isFile()) {
        throw refusal(
          `${basename(this.path)} is not a regular file`,
          'Give the path to your health-roadmap.json — a pipe or a device cannot hold a record.',
        );
      }
    } catch (error) {
      if (error instanceof StorageError) throw error;
      // No such file — reported below, in the same words as an unreadable one.
    }
    try {
      return readFileSync(this.path, 'utf8');
    } catch {
      throw refusal(
        `Cannot read ${basename(this.path)}`,
        'Give the path to your health-roadmap.json — see docs/agent-access.md for where each backend keeps it.',
      );
    }
  }

  async read(fileName: string, signal?: AbortSignal): Promise<ReadResult> {
    signal?.throwIfAborted();
    this.only(fileName);
    const text = this.bytes();
    let body: unknown;
    try {
      body = JSON.parse(unmarked(text));
    } catch {
      throw new StorageError(
        `${basename(this.path)} is not valid JSON`,
        'The file may be a partial write. Restore it from your cloud provider’s version history.',
        undefined, undefined, undefined, 'no-answer', // an answer that cannot be used
      );
    }
    // A file that exists and holds `null` is not a fresh start: the document
    // spec reads a null body as "nobody has saved yet" and would hand back a
    // blank record, so a write would replace whatever this file really is.
    if (body === null) throw new RecordShapeError('it holds only null');
    return { body, version: stampOf(text) };
  }

  /**
   * Replace the record: re-read, refuse if it moved, keep a backup, then swap
   * the bytes atomically. The precondition is what makes a lost update
   * impossible — `SyncManager` catches the `ConflictError`, re-reads, re-merges
   * and tries again, so a second writer costs a retry rather than an edit.
   *
   * What is on disk right now needs no shape check: the version it is compared
   * against was returned by a `read()` the document spec has already vetted, so
   * bytes that still hash the same are the bytes that passed.
   */
  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal): Promise<WriteResult> {
    signal?.throwIfAborted();
    this.only(fileName);
    const lock = await this.lock();
    // Once the replace lands the write has happened, and nothing after it may
    // report it as failed: a cleanup step that throws becomes a warning.
    let version: string | undefined;
    const unfinished = new Set<string>();
    const step = (name: string, run: () => void) => {
      if (version === undefined) return run();
      try {
        run();
      } catch {
        unfinished.add(name);
      }
    };
    try {
      const current = this.bytes();
      if (stampOf(current) !== expectedVersion) {
        throw new ConflictError(`${basename(this.path)} changed since it was read`);
      }
      const mode = this.mode();
      // An erase raises the counter, and `pruneErased` below deletes every
      // copy that predates it — including the one this write would have just
      // made. Making it and then removing it left `lastBackup` naming a file
      // that no longer exists, so the CLI and the MCP server both told the
      // user to look for it. Erase means no backups left (US-31 AC8).
      const erasing = epochOf(body) > epochOf(this.parsed(current));
      this.lastBackup = erasing ? '' : this.backup(current, mode);
      const next = `${JSON.stringify(body, null, 2)}\n`;
      if (!this.ownsLock(lock)) {
        throw refusal(
          'The local record lock changed during the write',
          'The write was stopped. Close all record writers and investigate the lock before retrying.',
        );
      }
      this.replace(next, mode);
      version = stampOf(next);
      // Trimmed only now: a replace that failed leaves every old copy in place.
      if (!erasing) step('prune old backups', () => this.trim(this.lastBackup));
      step(ERASE_STEP, () => this.pruneErased(body));
    } finally {
      try {
        step('remove the lock file', () => {
          if (this.ownsLock(lock)) rmSync(this.lockPath);
        });
      } finally {
        step('close the lock file', () => closeSync(lock));
      }
    }
    return unfinished.size ? { version, warning: this.unfinished([...unfinished]) } : { version };
  }

  /** The warning for a landed write: the steps that failed, never their error text. */
  private unfinished(steps: string[]): string {
    const name = basename(this.path);
    const erase = steps.includes(ERASE_STEP) ? ' Copies from before the erase are still on disk; the next save removes them.' : '';
    const left = steps.includes('remove the lock file')
      ? ` The lock file ${name}.lock was left in place; remove it only when no other writer is running.`
      : '';
    return `${name} was written, but cleanup did not finish: could not ${steps.join(', ')}.${erase}${left}`;
  }

  private get lockPath(): string {
    return `${this.path}.lock`;
  }

  /**
   * Hold an exclusive lock file across the whole check-backup-replace, so two
   * writers cannot both pass the stale-bytes check on the same bytes and have
   * the second rename silently discard the first's edit. `wx` is one atomic
   * syscall — the kernel picks the winner — and the loser waits its turn and
   * then conflicts honestly on the bytes the winner left.
   */
  private async lock(): Promise<number> {
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        // Keep the descriptor open so an unlinked lock's inode cannot be reused.
        return openSync(this.lockPath, 'wx', 0o600);
      } catch (error) {
        // EEXIST is another writer holding it — everything else means we
        // cannot make a lock here at all (an unwritable folder), and waiting
        // five seconds to say so would be a stall on top of a failure.
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw refusal(
            `Cannot write beside ${basename(this.path)}`,
            'Check the folder is writable, then try again. Your record was not changed.',
          );
        }
        // Age cannot distinguish a crashed process from a suspended one. Never
        // steal a lock: PID checks also cannot prove ownership across machines
        // or PID reuse, and competing reclaimers introduce another unlink race.
        if (Date.now() > until) {
          throw refusal(
            `Another program is writing ${basename(this.path)} and did not finish`,
            `${lockAge(this.lockPath)} Nothing was changed. Retry later. If the lock persists, terminate all record writers before investigating it; never remove a lock while a writer might resume.`,
          );
        }
        await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS));
      }
    }
  }

  /**
   * Cooperative writers on one local filesystem never replace an owned lock.
   * Identity checks also refuse an already replaced lock. They are not fencing
   * against old clients, external lock deletion, or cloud/network filesystems.
   * Orphan recovery requires exclusive offline access; it is not automated.
   */
  private ownsLock(fd: number): boolean {
    try {
      const held = fstatSync(fd);
      const current = lstatSync(this.lockPath);
      return current.isFile() && held.dev === current.dev && held.ino === current.ino;
    } catch {
      return false;
    }
  }

  /**
   * The record's own permissions, narrowed to its owner. A record left group-
   * or world-readable is health data anyone with an account on the machine can
   * read; every copy this class makes takes the same mode, so widening it once
   * would widen the backups too.
   */
  private mode(): number {
    let mode: number;
    try {
      mode = statSync(this.path).mode & 0o777;
    } catch {
      return 0o600; // No file yet; stay private.
    }
    if (mode & 0o077) {
      mode &= 0o700;
      // Best effort, and never fatal: the copies this write creates are made
      // at the narrowed mode and the rename replaces the original with one of
      // them, so a record the user cannot chmod (someone else's file, a mount
      // that refuses it) still ends up private. Left uncaught it threw a raw
      // EPERM carrying the absolute path.
      try {
        chmodSync(this.path, mode);
      } catch {
        // The rename does the narrowing.
      }
    }
    return mode;
  }

  /** The record as JSON, or null when the bytes are not JSON at all. */
  private parsed(text: string): unknown {
    try {
      return JSON.parse(unmarked(text));
    } catch {
      return null;
    }
  }

  /** Where this write's backup goes. Overridable seam for the symlink test. */
  private backupPath(): string {
    // Two writes inside one millisecond share a timestamp, and the second copy
    // would silently overwrite the first backup — a rollback step lost.
    // Suffixes sort between their own millisecond and the next, so pruning
    // stays ordered. No colons: Windows cannot create such a name at all, so
    // an ISO timestamp straight from `toISOString` fails every save there.
    const now = new Date().toISOString().replace(/:/g, '-');
    let dest = `${this.path}.bak-${now}`;
    for (let n = 2; existsSync(dest); n++) dest = `${this.path}.bak-${now}-${n}`;
    return dest;
  }

  /** Copy the record beside itself. */
  private backup(text: string, mode: number): string {
    const dest = this.backupPath();
    try {
      // Create it, rather than copy onto it: a `.bak-` name planted as a
      // symlink would otherwise take the record's bytes wherever it points.
      create(dest, text, mode);
    } catch {
      throw refusal(
        `Cannot write a backup beside ${basename(this.path)}`,
        'Check the folder is writable, then try again. Your record was not changed.',
      );
    }
    return basename(dest);
  }

  /** Remove all but the newest few backups; `made` is this write's own. */
  private trim(made: string): void {
    // Backups named before the colon-free rule carry `:` (0x3A), which sorts
    // AFTER `-` (0x2D), so a plain sort reads an older colon name as the
    // newest and prunes a newer one instead. Compare on a normalised key.
    const key = (name: string) => name.replace(/:/g, '-');
    // Every other copy was made before this write. One named after `made`
    // (a clock that went back, or `-2` against `-15`) sorts as older, so the
    // trim keeps the copy `lastBackup` names.
    const older = (name: string) => Number(key(name) > key(made));
    const order = (a: string, b: string) => older(b) - older(a) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
    // Only names ending the way `backupPath` names do (either separator,
    // optional `-n`). Any other `.bak-` sibling is the person's own copy:
    // rotating it pushed this write's backup out while `lastBackup` named it.
    const ours = /\.bak-\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}[-:]\d{2}\.\d{3}Z(-\d+)?$/;
    for (const name of this.siblings().filter((n) => ours.test(n)).sort(order).slice(0, -BACKUPS_KEPT)) {
      rmSync(join(dirname(this.path), name), { force: true });
    }
  }

  /** Every `.bak-` sibling of the record, by name. */
  private siblings(): string[] {
    const prefix = `${basename(this.path)}.bak-`;
    return readdirSync(dirname(this.path)).filter((name) => name.startsWith(prefix));
  }

  /**
   * Erasing the record bumps `meta.eraseEpoch`, and the widget that did it
   * cannot reach these backups: rotation alone would keep the erased data for
   * three more writes, or forever on a record nobody writes again. So every
   * write drops the copies that predate the current epoch. A sibling that does
   * not read as a record is somebody else's file — it stays.
   */
  private pruneErased(body: object): void {
    const epoch = epochOf(body);
    if (epoch <= 0) return;
    for (const name of this.siblings()) {
      const file = join(dirname(this.path), name);
      let meta: unknown;
      try {
        const text = regularText(file);
        if (text === null) continue;
        meta = (JSON.parse(unmarked(text)) as { meta?: unknown } | null)?.meta;
      } catch {
        continue;
      }
      if (typeof meta !== 'object' || meta === null) continue;
      // A backup from before the counter existed has no epoch at all: that is
      // exactly the pre-erase copy, so absent counts as zero.
      const was = (meta as { eraseEpoch?: unknown }).eraseEpoch;
      if ((typeof was === 'number' ? was : 0) < epoch) rmSync(file, { force: true });
    }
  }

  /** Where this write's temp file goes. Overridable seam for the symlink test. */
  private tempPath(): string {
    // Unguessable, so nothing can be waiting at the name we are about to
    // create — the pid is public and reused.
    return `${this.path}.tmp-${randomBytes(8).toString('hex')}`;
  }

  /**
   * Write a temp file in the same folder, then rename over the original, so a
   * failed write leaves the old file whole rather than half of the new one.
   * Honest limit: a SIGKILL between the two calls leaves a `.tmp-` sibling
   * behind (harmless, and .gitignored). After the rename there is no temp
   * left, so nothing runs there that could fail a write that landed.
   */
  private replace(text: string, mode: number): void {
    const temp = this.tempPath();
    const clear = () => {
      try { rmSync(temp, { force: true }); } catch { /* a leftover `.tmp-` is harmless; the failure below is what matters */ }
    };
    try {
      create(temp, text, mode);
    } catch {
      clear();
      throw refusal(`Cannot write ${basename(this.path)}`, 'Check the file and its folder are writable. Your record was not changed.');
    }
    try {
      renameSync(temp, this.path);
    } catch {
      clear();
      // A rename that reports a failure can still have landed (a network filesystem): the safe side.
      throw new StorageError(`Cannot write ${basename(this.path)}`, LANDED_HINT, undefined, undefined, undefined, 'may-have-landed');
    }
  }

  async readDocument(): Promise<Blob> {
    throw refusal('The local file adapter does not read uploaded documents.');
  }

  async writeDocument(): Promise<void> {
    throw refusal('The local file adapter does not write uploaded documents.');
  }
}
