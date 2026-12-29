/**
 * GitHub storage adapter — the developer / privacy backend (implementation plan
 * §4.1). GitHub's OAuth token endpoints are NOT CORS-enabled and require a
 * client secret, so a browser PKCE flow is impossible. Instead the user pastes a
 * **fine-grained personal access token** scoped to ONE repository with Contents
 * read+write and Metadata read (implicit on every fine-grained PAT, and what
 * the repo-visibility guard reads) — repo-scoped by construction. This is an
 * advanced, dev-audience tier, not the grandma flow.
 *
 * Storage: record files (`health-roadmap.json`, `chat-history.json`, …) live on
 * the repo's default branch; each file's `sha` is its optimistic-concurrency
 * version token. Uploaded documents live under `documents/`.
 *
 * LIMIT: the Contents API leaves out the content of a file over 1 MB, so
 * `fileContent` fetches it from the blobs address, which stops at 100 MB.
 */
import { GITHUB_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';
import { answerOutcome, ConflictError, StorageError, fetchOrFail, jsonBody, type ReadResult, type SignInAdapter, type WriteResult } from '@roadmap/health-core/adapter';
import { TRANSFER_DEADLINE_MS, timeoutDeadline } from '@roadmap/health-core/transfer-deadline';
import { getSignIn, logOffId, safeRemoveItem, writeSignIn, type LogOffId, type SignInWrite } from '../lib/storage';
import { encodeStoragePath, legacyDocumentUrl } from './storage-path';
import { bytesToBase64, base64ToBytes } from '../lib/base64';

export { GITHUB_CONFIG_KEY as CONFIG_KEY } from '../lib/browser-keys';
const API = 'https://api.github.com';

export interface GitHubConfig {
  /** Fine-grained PAT, scoped to one repo, Contents read+write. Stored locally only. */
  token: string;
  owner: string;
  repo: string;
}

/** A file from the contents address, or a blob, which has the same fields. */
interface ContentsAnswer { content?: string; sha: string; size?: number; encoding?: string }

function loadConfig(): GitHubConfig | null {
  return getSignIn<GitHubConfig>(CONFIG_KEY);
}

export class GitHubAdapter implements SignInAdapter {
  readonly id = 'github' as const;
  readonly label = 'GitHub';
  private config: GitHubConfig | null;
  private privacyCheck?: Promise<void>;
  /** The last record file over 1 MB that parsed, so a check of an unchanged one downloads nothing (US-09 AC13c). */
  private kept?: { sha: string; content: string };

  /** First connect: pass the pasted config. Reconnect: omit, loads from storage.
   *  `gen`: the log-off id this sign-in began under, which its saves carry (US-09 AC45). */
  constructor(config?: GitHubConfig, readonly gen: LogOffId = logOffId()) {
    this.config = config ?? loadConfig();
  }

  sameAccount(): boolean {
    const stored = loadConfig();
    return !!this.config && stored?.owner === this.config.owner && stored.repo === this.config.repo && stored.token === this.config.token;
  }

  isConnected(): boolean {
    return !!(this.config?.token && this.config.owner && this.config.repo);
  }

  /** The pasted token, else null. Read only (US-09 AC67). */
  heldToken(): { token: string | null; grant: 'pat' } {
    return { token: this.config?.token || null, grant: 'pat' };
  }

  /**
   * The account's primary verified email, read HERE in the browser for the
   * reminders opt-in (US-17 AC7): only the address crosses to Brad's server,
   * never the PAT (which holds write access to the repo the health data lives
   * in). Null when the fine-grained token lacks the account permission "Email
   * addresses: read-only" — the control then asks for the address once.
   * Throws on a transient failure (the caller retries next visit), including
   * a read that takes over 10 s: app load holds the schedule push until the
   * enrolment that waits on it settles (US-17 AC12).
   */
  async accountEmail(): Promise<string | null> {
    if (!this.config?.token) throw new StorageError('GitHub is not connected.', undefined, undefined, undefined, undefined, 'refused');
    const deadline = timeoutDeadline(TRANSFER_DEADLINE_MS.accountEmail);
    try {
      const res = await fetch(`${API}/user/emails`, { headers: this.headers(), signal: deadline.signal });
      if (res.status === 403 || res.status === 404) return null;
      if (!res.ok) throw new StorageError(`GitHub email read failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
      const emails = (await res.json()) as Array<{ email: string; primary: boolean; verified: boolean }>;
      const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
      return primary ? primary.email.toLowerCase() : null;
    } finally {
      deadline.clear();
    }
  }

  /**
   * Validate the pasted token + repo against the repo endpoint, then persist.
   * No redirect — the credential is user-supplied, not OAuth.
   */
  async connect(): Promise<void> {
    await this.signIn();
  }

  /** `connect`, answering how this adapter's own sign-in write ended (US-09 AC45; `storage-full` for AC77's line). */
  async signIn(): Promise<SignInWrite> {
    if (!this.config?.token || !this.config.owner || !this.config.repo) {
      throw new StorageError('GitHub needs a token, owner, and repo.', undefined, undefined, undefined, undefined, 'refused');
    }
    await this.ensurePrivate();
    return writeSignIn(CONFIG_KEY, this.config, this.gen);
  }

  async disconnect(): Promise<void> {
    this.config = null;
    this.kept = undefined;
    this.privacyCheck = undefined;
    safeRemoveItem(CONFIG_KEY);
  }

  // --- file ops -------------------------------------------------------------

  async read(fileName: string): Promise<ReadResult> {
    // GitHub lets a browser reuse this answer for 60 s. A reused one carries an old sha (US-09 AC13i).
    const res = await fetchOrFail('GitHub', this.contentsUrl(fileName), { headers: this.headers(), cache: 'no-cache' });
    if (res.status === 404) return { body: null, version: null };
    if (!res.ok) throw new StorageError(`GitHub read failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    const json = (await res.json()) as ContentsAnswer;
    // Never read a file GitHub would not hand over as "no record": the next save would overwrite it (US-09 AC13c).
    const content = await this.fileContent('GitHub read', json);
    if (content === null) {
      throw new StorageError('GitHub read failed: the file is larger than the 1 MB the Contents API returns inline.', undefined, undefined, undefined, undefined, 'no-answer');
    }
    let body: unknown = null;
    if (content) {
      try {
        body = JSON.parse(new TextDecoder().decode(base64ToBytes(content))) as unknown;
        if (!json.content && this.config) this.kept = { sha: json.sha, content }; // not after a log-off
      } catch (error) {
        throw new StorageError('GitHub read failed: file is not valid JSON (possible corruption).', undefined, error, undefined, undefined, 'no-answer');
      }
    }
    return { body, version: json.sha ?? null };
  }

  async write(fileName: string, body: object, expectedVersion: string | null): Promise<WriteResult> {
    await this.ensurePrivate();
    const payload: Record<string, unknown> = {
      message: `Update ${fileName}`,
      content: bytesToBase64(new TextEncoder().encode(JSON.stringify(body))),
    };
    if (expectedVersion) payload.sha = expectedVersion; // omitted on first create
    const res = await fetchOrFail('GitHub', this.contentsUrl(fileName), {
      method: 'PUT',
      headers: this.headers(),
      body: JSON.stringify(payload),
      mayHaveWritten: true,
    });
    // 409 (sha out of date) / 422 (sha mismatch, or "already exists" on create) → conflict.
    if (res.status === 409 || res.status === 422) {
      throw new ConflictError(`GitHub write conflict: ${await res.text()}`);
    }
    if (!res.ok) throw new StorageError(`GitHub write failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
    const json = (await res.json()) as { content?: { sha?: string } };
    const sha = json.content?.sha;
    if (!sha) throw new StorageError('GitHub write returned no sha.', undefined, undefined, undefined, undefined, 'may-have-landed');
    return { version: sha };
  }

  async readDocument(ref: string): Promise<Blob> {
    const url = this.contentsUrl(ref);
    let res = await fetchOrFail('GitHub', url, { headers: this.headers(), timeoutMs: TRANSFER_DEADLINE_MS.document });
    const legacy = res.status === 404 ? legacyDocumentUrl(url, this.contentsUrl(''), ref) : null;
    if (legacy) res = await fetchOrFail('GitHub', legacy, { headers: this.headers(), timeoutMs: TRANSFER_DEADLINE_MS.document });
    if (!res.ok) throw new StorageError(`GitHub document read failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    const file = (await res.json()) as ContentsAnswer;
    const content = await this.fileContent('GitHub document read', file, TRANSFER_DEADLINE_MS.document);
    const bytes = content && base64ToBytes(content);
    if (!bytes || (file.size && bytes.length !== file.size)) throw new StorageError(`GitHub document empty or too large (>1 MB).`, undefined, undefined, undefined, undefined, 'no-answer');
    return new Blob([bytes]);
  }

  async writeDocument(ref: string, bytes: Blob): Promise<void> {
    await this.ensurePrivate();
    const content = bytesToBase64(new Uint8Array(await bytes.arrayBuffer()));
    const put = (sha?: string): Promise<Response> =>
      fetchOrFail('GitHub', this.contentsUrl(ref), {
        method: 'PUT',
        headers: this.headers(),
        body: JSON.stringify(sha ? { message: `Update ${ref}`, content, sha } : { message: `Update ${ref}`, content }),
        timeoutMs: TRANSFER_DEADLINE_MS.document,
        mayHaveWritten: true, // an upload with no answer may have landed (US-09 AC13d, AC53)
      });
    // Documents use write-once ids, so the create usually succeeds without a
    // sha; only on an overwrite conflict do we fetch the sha and retry once.
    let res = await put();
    if (res.status === 409 || res.status === 422) {
      const head = await fetchOrFail('GitHub', this.contentsUrl(ref), { headers: this.headers() });
      const sha = head.ok ? ((await head.json()) as { sha?: string }).sha : undefined;
      res = await put(sha);
    }
    if (!res.ok) throw new StorageError(`GitHub document write failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status, true));
  }

  // --- helpers --------------------------------------------------------------

  /**
   * The file's base64: '' when it is empty, null when GitHub did not hand it
   * over. Over 1 MB the bytes come from the blob the answer's sha names. A sha
   * names one content for good, so it stays the right version for these bytes
   * even if another device saves between the two requests (US-09 AC13c).
   */
  private async fileContent(what: string, file: ContentsAnswer, timeoutMs?: number): Promise<string | null> {
    if (file.content || (file.encoding !== 'none' && !file.size)) return file.content ?? '';
    if (this.kept && this.kept.sha === file.sha) return this.kept.content;
    const res = await fetchOrFail('GitHub', `${this.repoUrl()}/git/blobs/${file.sha}`, { headers: this.headers(), timeoutMs });
    if (!res.ok) throw new StorageError(`${what} failed (${res.status}).`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    const blob = await jsonBody<ContentsAnswer | null>(res);
    return blob?.sha === file.sha && blob.content ? blob.content : null;
  }

  /**
   * Refuse a repository that is not private. Fails CLOSED: any status other
   * than a 200 saying `private: true` throws, because a token that can PUT
   * contents always carries Metadata:read, so this GET cannot legitimately
   * fail.
   */
  private async assertPrivate(): Promise<void> {
    if (!this.config) throw new StorageError('GitHub is not connected.', undefined, undefined, undefined, undefined, 'refused');
    // Sends no write: an answer the table does not refuse got no answer, never may have landed (US-10 AC16).
    const res = await fetchOrFail('GitHub', `${API}/repos/${this.config.owner}/${this.config.repo}`, {
      headers: this.headers(),
    });
    if (res.status === 401 || res.status === 403) {
      throw new StorageError('GitHub rejected the token — check it has Contents read+write on this repo.', undefined, undefined, res.status, undefined, 'refused');
    }
    if (res.status === 404) {
      throw new StorageError('GitHub repo not found — check owner/repo and that the token can see it.', undefined, undefined, res.status, undefined, 'refused');
    }
    if (!res.ok) {
      throw new StorageError(`GitHub connect failed (${res.status}): ${await res.text()}`, undefined, undefined, res.status, undefined, answerOutcome(res.status));
    }
    const repo = (await res.json()) as { private?: boolean };
    if (repo.private !== true) {
      throw new StorageError('This repository is public. Choose a private one, or your health record would be published.', undefined, undefined, undefined, undefined, 'refused');
    }
  }

  /**
   * Once per adapter instance, before the first write — a saved connection
   * resumes with a bare `new GitHubAdapter()` and never calls connect(), so
   * the connect-time check alone would miss a repo connected before the guard
   * existed, or flipped public since. The PROMISE is memoised, so concurrent
   * first writes share one GET; a rejection clears it so a transient failure
   * re-checks next time. Reads stay ungated.
   */
  private ensurePrivate(): Promise<void> {
    if (!this.privacyCheck) {
      this.privacyCheck = this.assertPrivate().catch((error: unknown) => {
        this.privacyCheck = undefined;
        throw error;
      });
    }
    return this.privacyCheck;
  }

  private repoUrl(): string {
    if (!this.config) throw new StorageError('GitHub is not connected.', undefined, undefined, undefined, undefined, 'refused');
    return `${API}/repos/${this.config.owner}/${this.config.repo}`;
  }

  private contentsUrl(path: string): string {
    return `${this.repoUrl()}/contents/${encodeStoragePath(path)}`;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.config?.token ?? ''}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    };
  }
}
