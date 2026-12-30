/**
 * Self-host (WebDAV) storage adapter — the privacy-maximalist / own-server
 * backend (implementation plan §4.1). The user points it at any WebDAV directory
 * they control (Nextcloud, ownCloud, Apache mod_dav, …) with Basic-auth
 * credentials. Folder-scoped by construction: every path is relative to the one
 * directory URL the user supplies.
 *
 * Optimistic concurrency uses the WebDAV ETag (mirrors Dropbox `rev` / GitHub
 * `sha`): read returns the ETag, write uses `If-None-Match: *` on create and
 * `If-Match` on update; 412 → ConflictError → SyncManager re-reads, merges, retries.
 *
 * SELF-HOST REQUIREMENTS (the user configures these on their server):
 *   - CORS: allow the app origin for GET/PUT/PROPFIND/MKCOL and the HEAD ETag
 *     fallback; allow Authorization, Content-Type, Depth, If-Match and
 *     If-None-Match request headers; expose ETag (Access-Control-Expose-Headers).
 *   - A server that returns ETags (Nextcloud/ownCloud/mod_dav do). Without them
 *     writes degrade to last-write-wins — see the implementation build log.
 * iOS note: WebDAV is the only self-host path on iOS (no File System Access API).
 */
import { WEBDAV_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';
import { answerOutcome, ConflictError, StorageError, fetchOrFail, type ReadResult, type SignInAdapter, type WriteResult } from '@roadmap/health-core/adapter';
import { TRANSFER_DEADLINE_MS } from '@roadmap/health-core/transfer-deadline';
import { getSignIn, logOffId, safeRemoveItem, writeSignIn, type LogOffId, type SignInWrite } from '../lib/storage';
import { encodeStoragePath, legacyDocumentUrl } from './storage-path';
import { bytesToBase64 } from '../lib/base64';

export { WEBDAV_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';

export interface WebDavConfig {
  /** Base WebDAV directory URL the app confines itself to (trailing slash optional). */
  url: string;
  username: string;
  password: string;
}

function loadConfig(): WebDavConfig | null {
  return getSignIn<WebDavConfig>(CONFIG_KEY);
}

/** UTF-8-safe Basic credential (handles non-ASCII passwords). */
function basicAuth(username: string, password: string): string {
  return `Basic ${bytesToBase64(new TextEncoder().encode(`${username}:${password}`))}`;
}

export class WebDavAdapter implements SignInAdapter {
  readonly id = 'self-host' as const;
  readonly label = 'Self-host (WebDAV)';
  private config: WebDavConfig | null;

  /** First connect: pass the config. Reconnect: omit, loads from storage.
   *  `gen`: the log-off id this sign-in began under, which its saves carry (US-09 AC45). */
  constructor(config?: WebDavConfig, readonly gen: LogOffId = logOffId()) {
    this.config = config ?? loadConfig();
  }

  sameAccount(): boolean {
    const stored = loadConfig();
    return !!this.config && stored?.url === this.config.url && stored.username === this.config.username && stored.password === this.config.password;
  }

  isConnected(): boolean {
    return !!(this.config?.url && this.config.username);
  }

  /** Validate reachability + credentials with a PROPFIND, then persist. */
  async connect(): Promise<void> {
    await this.signIn();
  }

  /** `connect`, answering how this adapter's own sign-in write ended (US-09 AC45; `storage-full` for AC77's line). */
  async signIn(): Promise<SignInWrite> {
    if (!this.config?.url || !this.config.username) {
      throw new StorageError('Self-host needs a URL, username, and password.', undefined, undefined, undefined, undefined, 'refused');
    }
    const res = await fetchOrFail('Self-host', this.urlFor(''), {
      method: 'PROPFIND',
      headers: { ...this.authHeaders(), Depth: '0' },
    });
    if (res.status === 401) throw new StorageError('Self-host rejected the credentials.', undefined, undefined, res.status, undefined, 'refused');
    // 207 Multi-Status is the WebDAV success for PROPFIND.
    if (!res.ok && res.status !== 207) {
      throw new StorageError(`Self-host connect failed (${res.status}). Check the URL and the server's CORS settings.`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    }
    return writeSignIn(CONFIG_KEY, this.config, this.gen);
  }

  async disconnect(): Promise<void> {
    this.config = null;
    safeRemoveItem(CONFIG_KEY);
  }

  // --- file ops -------------------------------------------------------------

  async read(fileName: string): Promise<ReadResult> {
    // Last-Modified with no Cache-Control lets a browser reuse this answer. A reused one carries an old ETag (US-09 AC13j).
    const res = await fetchOrFail('Self-host', this.urlFor(fileName), { headers: this.authHeaders(), cache: 'no-cache' });
    if (res.status === 404) return { body: null, version: null };
    if (!res.ok) throw new StorageError(`Self-host read failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    const etag = res.headers.get('etag');
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? (JSON.parse(text)) : null;
    } catch (error) {
      throw new StorageError('Self-host read failed: file is not valid JSON (possible corruption).', undefined, error, undefined, undefined, 'no-answer');
    }
    // Reserve null for a missing resource; '' keeps existing no-ETag files LWW.
    return { body, version: etag ?? '' };
  }

  async write(fileName: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    const headers: Record<string, string> = { ...this.authHeaders(), 'Content-Type': 'application/json' };
    // Create only if absent; an existing no-ETag resource ('') stays LWW.
    if (expectedVersion === null) headers['If-None-Match'] = '*';
    // If-Match never matches a weak tag (RFC 9110 13.1.1), and a proxy that compresses marks the server's own tag weak: send both forms.
    else if (expectedVersion) headers['If-Match'] = expectedVersion.replace(/^W\/(".*")$/, '$1, $&');
    const res = await fetchOrFail('Self-host', this.urlFor(fileName), { method: 'PUT', headers, body: JSON.stringify(body), mayHaveWritten: true });
    if (res.status === 412) {
      throw new ConflictError('Self-host write conflict: the file changed since last read.');
    }
    if (!res.ok) throw new StorageError(`Self-host write failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
    // Prefer the ETag from the PUT response; fall back to a HEAD if the server
    // didn't include it. '' = the server exposes no ETag → next write is LWW.
    let etag = res.headers.get('etag');
    if (!etag) {
      try {
        const head = await fetchOrFail('Self-host', this.urlFor(fileName), { method: 'HEAD', headers: this.authHeaders() });
        etag = head.headers.get('etag');
      } catch {
        /* HEAD unsupported/blocked — degrade to LWW */
      }
    }
    return { version: etag ?? '' };
  }

  async readDocument(ref: string): Promise<Blob> {
    const url = this.urlFor(ref);
    let res = await fetchOrFail('Self-host', url, { headers: this.authHeaders(), timeoutMs: TRANSFER_DEADLINE_MS.document });
    const legacy = res.status === 404 ? legacyDocumentUrl(url, this.urlFor(''), ref) : null;
    if (legacy) res = await fetchOrFail('Self-host', legacy, { headers: this.authHeaders(), timeoutMs: TRANSFER_DEADLINE_MS.document });
    if (!res.ok) throw new StorageError(`Self-host document read failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    return res.blob();
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    const put = (): Promise<Response> =>
      fetchOrFail('Self-host', this.urlFor(ref), { method: 'PUT', headers: this.authHeaders(), body: bytes, timeoutMs: TRANSFER_DEADLINE_MS.document, mayHaveWritten: true });
    let res = await put();
    if (res.status === 409) {
      // Parent collection missing — create it, then retry once.
      await this.ensureCollection(ref);
      res = await put();
    }
    if (!res.ok) throw new StorageError(`Self-host document write failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
  }

  // --- helpers --------------------------------------------------------------

  /** MKCOL the parent collection of `ref` (e.g. 'documents/'). Ignores "exists". */
  private async ensureCollection(ref: string): Promise<void> {
    const slash = ref.lastIndexOf('/');
    if (slash < 0) return;
    await fetchOrFail('Self-host', this.urlFor(ref.slice(0, slash + 1)), { method: 'MKCOL', headers: this.authHeaders() });
  }

  private urlFor(path: string): string {
    if (!this.config) throw new StorageError('Self-host is not connected.', undefined, undefined, undefined, undefined, 'refused');
    return this.config.url.replace(/\/?$/, '/') + encodeStoragePath(path);
  }

  private authHeaders(): Record<string, string> {
    if (!this.config) throw new StorageError('Self-host is not connected.', undefined, undefined, undefined, undefined, 'refused');
    return { Authorization: basicAuth(this.config.username, this.config.password) };
  }
}
