import { chmodSync, closeSync, constants, existsSync, fchmodSync, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { ConflictError, LANDED_HINT, ROADMAP_FILE_NAME, StorageError, type ReadResult, type StorageAdapter, type WriteResult } from './adapter';
import { RecordShapeError } from './migrate';

export const BACKUPS_KEPT = 3;

const LOCK_RETRY_MS = 25;
const LOCK_WAIT_MS = 5_000;

const ERASE_STEP = 'prune copies from before the erase';

/** Content hash rather than mtime+size: same-millisecond, same-length writes are indistinguishable by stat. */
function stampOf(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

// Match Response.text() on the leading BOM. The version hashes the UTF-8 text including any BOM.
const unmarked = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);

function epochOf(body: unknown): number {
  const epoch = (body as { meta?: { eraseEpoch?: unknown } } | null)?.meta?.eraseEpoch;
  return typeof epoch === 'number' ? epoch : 0;
}

// Exclusive create (`wx`) prevents writing through a planted symlink. Flush the file before rename.
function create(dest: string, text: string, mode: number): void {
  const fd = openSync(dest, 'wx', mode);
  try {
    // Loop writeSync because a single call may short-write and truncate the record.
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

// Opening a pipe can block. Check and read one descriptor so a swapped-in file is never read.
function regularText(file: string): string | null {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    return fstatSync(fd).isFile() ? readFileSync(fd, 'utf8') : null;
  } finally {
    closeSync(fd);
  }
}

function lockAge(lockPath: string): string {
  const name = basename(lockPath);
  let ms = -1;
  try {
    ms = Date.now() - lstatSync(lockPath).mtimeMs;
  } catch {}
  if (ms < 0) return `The age of the lock file ${name} is unknown.`;
  const units: Array<[string, number]> = [['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000], ['second', 1_000]];
  let larger: [string, number] | undefined;
  for (const unit of units) {
    const [, size] = unit;
    if (ms >= size || unit[0] === 'second') {
      const [label, scale] = larger && Math.round(ms / size) * size >= larger[1] ? larger : unit;
      const n = Math.round(ms / scale);
      return `The lock file ${name} is about ${n} ${label}${n === 1 ? '' : 's'} old.`;
    }
    larger = unit;
  }
  throw new Error('Lock age needs a seconds unit');
}

const refusal = (message: string, hint?: string): StorageError => new StorageError(message, hint, undefined, undefined, undefined, 'refused');

export class FileAdapter implements StorageAdapter {
  readonly id = 'file' as const;
  readonly label = 'Local file';

  readonly path: string;

  lastBackup = '';

  constructor(rawPath: string) {
    // Resolve symlinks once: renameSync replaces a symlink rather than following it, which would orphan the real record.
    let path = rawPath;
    try {
      path = realpathSync.native(rawPath);
    } catch {}
    this.path = path;
  }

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
    // Check isFile() before reading so a FIFO or device node cannot hang readFileSync.
    try {
      if (!statSync(this.path).isFile()) {
        throw refusal(
          `${basename(this.path)} is not a regular file`,
          'Give the path to your health-roadmap.json — a pipe or a device cannot hold a record.',
        );
      }
    } catch (error) {
      if (error instanceof StorageError) throw error;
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
        undefined, undefined, undefined, 'no-answer',
      );
    }
    // Never return null for an existing file: callers treat null as an empty record and would overwrite it.
    if (body === null) throw new RecordShapeError('it holds only null');
    return { body, version: stampOf(text) };
  }

  async write(fileName: string, body: object, expectedVersion: string | null, signal?: AbortSignal): Promise<WriteResult> {
    signal?.throwIfAborted();
    this.only(fileName);
    // Hold the lock across the version check, backup and replace or two writers can silently lose an edit.
    const lock = await this.lock();
    // After rename succeeds, cleanup failures become warnings rather than failing a landed write.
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
      // Skip backup during erase: pre-erase copies are pruned and lastBackup must not name a deleted file.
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
      // Trim only after replacement succeeds so a failure leaves every backup intact.
      if (!erasing) step('prune old backups', () => this.trim(this.lastBackup));
      step(ERASE_STEP, () => this.pruneErased(body, lock));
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

  /** Lists failed post-write steps without raw error text (which may expose paths). */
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

  private async lock(): Promise<number> {
    const until = Date.now() + LOCK_WAIT_MS;
    for (;;) {
      try {
        // Keep the descriptor open so an unlinked lock's inode cannot be reused.
        return openSync(this.lockPath, 'wx', 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw refusal(
            `Cannot write beside ${basename(this.path)}`,
            'Check the folder is writable, then try again. Your record was not changed.',
          );
        }
        // Never steal a lock by age or PID: cannot distinguish suspended processes or prove ownership across PID reuse.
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

  // Only cooperating local writers are protected. Old clients, lock deletion and network filesystems can bypass this.
  // Orphan recovery requires exclusive offline access.
  private ownsLock(fd: number): boolean {
    try {
      const held = fstatSync(fd);
      const current = lstatSync(this.lockPath);
      return current.isFile() && held.dev === current.dev && held.ino === current.ino;
    } catch {
      return false;
    }
  }

  /** Strips group/world permission bits so the health record and its backups stay owner-only. */
  private mode(): number {
    let mode: number;
    try {
      mode = statSync(this.path).mode & 0o777;
    } catch {
      return 0o600;
    }
    if (mode & 0o077) {
      mode &= 0o700;
      // Best effort: rename still narrows permissions, and catching avoids leaking raw EPERM paths.
      try {
        chmodSync(this.path, mode);
      } catch {}
    }
    return mode;
  }

  private parsed(text: string): unknown {
    try {
      return JSON.parse(unmarked(text));
    } catch {
      return null;
    }
  }

  private backupPath(): string {
    // Replace colons for Windows compatibility; suffix same-millisecond writes so earlier backups are not overwritten.
    const now = new Date().toISOString().replace(/:/g, '-');
    let dest = `${this.path}.bak-${now}`;
    for (let n = 2; existsSync(dest); n++) dest = `${this.path}.bak-${now}-${n}`;
    return dest;
  }

  private backup(text: string, mode: number): string {
    const dest = this.backupPath();
    try {
      create(dest, text, mode);
    } catch {
      throw refusal(
        `Cannot write a backup beside ${basename(this.path)}`,
        'Check the folder is writable, then try again. Your record was not changed.',
      );
    }
    return basename(dest);
  }

  private trim(made: string): void {
    // Normalise ':' to '-': ASCII ':' sorts after '-', which would prune newer hyphenated backups.
    const key = (name: string) => name.replace(/:/g, '-');
    // Sort names after `made` (e.g. clock skew) as older so the backup `lastBackup` names is kept.
    const older = (name: string) => Number(key(name) > key(made));
    const order = (a: string, b: string) => older(b) - older(a) || (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
    // Rotation must leave other .bak- siblings alone. Erase checks them all.
    const ours = /\.bak-\d{4}-\d{2}-\d{2}T\d{2}[-:]\d{2}[-:]\d{2}\.\d{3}Z(-\d+)?$/;
    for (const name of this.siblings().filter((n) => ours.test(n)).sort(order).slice(0, -BACKUPS_KEPT)) {
      rmSync(join(dirname(this.path), name), { force: true });
    }
  }

  private siblings(kind = /^\.bak-/): string[] {
    const own = basename(this.path);
    return readdirSync(dirname(this.path)).filter((name) => name.startsWith(own) && kind.test(name.slice(own.length)));
  }

  // Rotation alone can leave erased data on disk forever. Check every .bak- sibling with an object-valued meta.
  // A missing erase epoch counts as zero. One that cannot be removed does not keep the others.
  // Only a temp file last written before this write took the lock can have no writer.
  private pruneErased(body: object, lock: number): void {
    const epoch = epochOf(body);
    if (epoch <= 0) return;
    const locked = fstatSync(lock).mtimeMs;
    let failed: unknown;
    for (const name of this.siblings(/^\.(bak-|tmp-[0-9a-f]{16}$)/)) {
      const file = join(dirname(this.path), name);
      const temp = name.startsWith('.tmp-', basename(this.path).length);
      let meta: unknown;
      try {
        if (temp && lstatSync(file).mtimeMs >= locked) continue;
        const text = regularText(file);
        if (text === null) continue;
        const record = this.parsed(text) as { meta?: unknown } | null;
        // A part-written temp file has no epoch to read, so it counts as zero too.
        meta = temp && record === null ? {} : record?.meta;
      } catch {
        continue;
      }
      if (typeof meta !== 'object' || meta === null) continue;
      const was = (meta as { eraseEpoch?: unknown }).eraseEpoch;
      if ((typeof was === 'number' ? was : 0) >= epoch) continue;
      try {
        rmSync(file, { force: true });
      } catch (error) {
        failed = error;
      }
    }
    if (failed) throw failed;
  }

  private tempPath(): string {
    // Random suffix prevents symlink pre-planting at a predictable name.
    return `${this.path}.tmp-${randomBytes(8).toString('hex')}`;
  }

  // Rename in the same folder so a failed write leaves the old file whole.
  // A write after an erase removes a .tmp- copy that a kill before rename left.
  private replace(text: string, mode: number): void {
    const temp = this.tempPath();
    const clear = () => {
      try { rmSync(temp, { force: true }); } catch {}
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
      // On a network filesystem a rename can land even when it reports failure.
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
