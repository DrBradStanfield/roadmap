/**
 * chat-history.json — the user's chat conversations, synced to THEIR cloud
 * (Phase 6). A SEPARATE file from health-roadmap.json (Brad, firm): chat is
 * high-churn, append-heavy, and not health-record data — keeping it out of the
 * roadmap file keeps both merges simple and both files small.
 *
 * Mirrors the roadmap file's sync envelope (schemaVersion + meta with a lamport
 * clock) so the same SyncManager loop (DocumentSpec) drives it. Merge semantics
 * (modelled on merge.ts `mergeDocuments`):
 *   - conversations union by id
 *   - `deleted` is a MONOTONIC tombstone — once true on any copy, true forever;
 *     a deleted conversation's messages are dropped (tombstones stay cheap)
 *   - within a conversation, messages union by id, ordered by createdAt
 *   - title/updatedAt come from the side whose conversation updated later
 *
 * Forward-compat follows migrate.ts H7: unknown fields are preserved on
 * round-trip; a file written by a NEWER schema refuses to migrate.
 */
import { asArray, isObject, SchemaTooNewError } from './migrate';
import { cmpStr } from './merge';
import { eraseLater } from './erase-identity';

export const CHAT_HISTORY_SCHEMA_VERSION = 1;

/** Newest conversations kept on write (matches the BYOK localStorage cap). */
export const CHAT_HISTORY_MAX_CONVERSATIONS = 50;
/** Prior turns a chat request carries: the BYOK transport and the widget's
 *  server both slice the conversation to this before it reaches the model. */
export const MAX_HISTORY_MESSAGES = 20;
/** Longest a prior turn may be when it travels with a request: never below
 *  the message limit, so a pasted question travels whole (US-15 AC26); the
 *  token budget in buildConversationMessages does the real trimming. */
export const MAX_HISTORY_TURN_CHARS = 8000;

/** `s` cut to at most `n` UTF-16 code units, never through a surrogate pair:
 *  an emoji astride the cut is dropped, not halved (US-15 AC26). */
export function cutText(s: string, n: number): string {
  const cut = s.slice(0, n);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export interface ChatFileMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string; // ISO
  /** Assistant turns: a fallback or refusal line, never re-served. Optional and
   *  set once at write: messages are immutable per id, so merge needs no rule. */
  isFallback?: true;
  /** Assistant turns: 'left', the reply carried edits and landed after the
   *  person opened another conversation, so none applied (US-15 AC92). Set once
   *  at write, like `isFallback`. Any other string is a later build's word: kept
   *  whole and written back, never drawn. */
  notSaved?: string;
}

export interface ChatFileConversation {
  id: string;
  title: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO — last message/edit; drives "newer side wins" fields
  /** Monotonic tombstone — once true on any device, true everywhere forever. */
  deleted?: boolean;
  /** The record's erase identity (`eraseIdentityOf`) when the first question
   *  was asked. Set once at creation; the merge keeps the earlier (US-11 AC11). */
  under?: string;
  messages: ChatFileMessage[];
}

export interface ChatHistoryFileMeta {
  createdAt: string;
  updatedAt: string;
  lastDeviceId: string;
  lamport: number;
}

export interface ChatHistoryFile {
  schemaVersion: number;
  meta: ChatHistoryFileMeta;
  conversations: ChatFileConversation[];
}

export function createEmptyChatHistoryFile(opts: { deviceId: string; now: string }): ChatHistoryFile {
  return {
    schemaVersion: CHAT_HISTORY_SCHEMA_VERSION,
    meta: {
      createdAt: opts.now,
      updatedAt: opts.now,
      lastDeviceId: opts.deviceId,
      lamport: 0,
    },
    conversations: [],
  };
}

/**
 * Normalise raw parsed JSON into a complete ChatHistoryFile (the untrusted
 * cloud-read boundary — same contract as migrate.ts `migrateFile`).
 * @throws SchemaTooNewError if the file is from a newer app version.
 */
export function migrateChatHistoryFile(
  raw: unknown,
  opts: { deviceId: string; now: string },
): ChatHistoryFile {
  if (!isObject(raw)) return createEmptyChatHistoryFile(opts);

  const version =
    typeof raw.schemaVersion === 'number' ? raw.schemaVersion : CHAT_HISTORY_SCHEMA_VERSION;
  if (version > CHAT_HISTORY_SCHEMA_VERSION) {
    throw new SchemaTooNewError(version, CHAT_HISTORY_SCHEMA_VERSION);
  }

  const rawMeta = isObject(raw.meta) ? raw.meta : {};
  const conversations: ChatFileConversation[] = asArray<unknown>(raw.conversations)
    .filter((c): c is Record<string, unknown> => isObject(c) && typeof c.id === 'string' && c.id.length > 0)
    .map(({ under, ...c }) => ({
      ...c,
      ...(typeof under === 'string' ? { under } : {}),
      id: c.id as string,
      title: typeof c.title === 'string' ? c.title : '',
      createdAt: typeof c.createdAt === 'string' ? c.createdAt : opts.now,
      updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : opts.now,
      // Keep valid turns whole (including future fields); malformed turns are
      // omitted on a later save, not quarantined or given replacement IDs.
      messages: asArray<unknown>(c.messages).filter((m): m is ChatFileMessage =>
        isObject(m) && typeof m.id === 'string' && m.id.length > 0 &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' && typeof m.createdAt === 'string')
        // The mark is kept as any string, a later build's word too; only a value that is not one is dropped (US-15 AC92).
        .map((m) => {
          if (!('notSaved' in m) || typeof m.notSaved === 'string') return m;
          const kept = { ...m };
          delete kept.notSaved;
          return kept;
        }),
    }));

  return {
    // Spread raw FIRST so unknown top-level fields survive a round-trip (H7).
    ...(raw as Record<string, unknown>),
    schemaVersion: CHAT_HISTORY_SCHEMA_VERSION,
    meta: {
      createdAt: typeof rawMeta.createdAt === 'string' ? rawMeta.createdAt : opts.now,
      updatedAt: typeof rawMeta.updatedAt === 'string' ? rawMeta.updatedAt : opts.now,
      lastDeviceId: typeof rawMeta.lastDeviceId === 'string' ? rawMeta.lastDeviceId : opts.deviceId,
      lamport: typeof rawMeta.lamport === 'number' ? rawMeta.lamport : 0,
    },
    conversations,
  } as ChatHistoryFile;
}

/** Union messages by id, ordered by createdAt (then id, for stability).
 *  Shared by the merge below and ChatHistoryStore's local append. */
export function mergeMessages(a: ChatFileMessage[], b: ChatFileMessage[]): ChatFileMessage[] {
  const map = new Map<string, ChatFileMessage>();
  for (const m of [...a, ...b]) {
    if (!map.has(m.id)) map.set(m.id, m);
  }
  // One exchange stamps its question and answer with one createdAt (ids
  // `u-<t>`, `a-<t>`): the question goes first. A total order on every copy,
  // so the merge stays commutative, and an old file re-sorts right (US-52 AC6).
  const rank = (m: ChatFileMessage) => (m.role === 'user' ? 0 : 1);
  return [...map.values()].sort(
    (x, y) => cmpStr(x.createdAt, y.createdAt) || rank(x) - rank(y) || cmpStr(x.id, y.id),
  );
}

/** The earlier of two stamps by the erase order; a tie (equal, or neither
 *  readable) by string, so the merge stays commutative (US-11 AC11). */
function earlierStamp(a: string | undefined, b: string | undefined): string | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  if (eraseLater(a, b)) return b;
  if (eraseLater(b, a)) return a;
  return cmpStr(a, b) <= 0 ? a : b;
}

function mergeConversation(
  a: ChatFileConversation,
  b: ChatFileConversation,
): ChatFileConversation {
  const newer = a.updatedAt >= b.updatedAt ? a : b;
  const deleted = a.deleted === true || b.deleted === true;
  const under = earlierStamp(a.under, b.under);
  return {
    // Newer side wins title/updatedAt and unknown per-conversation fields (H7).
    ...newer,
    createdAt: a.createdAt <= b.createdAt ? a.createdAt : b.createdAt,
    // The stamp is set once, so either side's is kept, a tombstone's too.
    ...(under === undefined ? {} : { under }),
    // A tombstone carries no content at all: no messages, and no title. The
    // title is the user's own words (it is the first thing they typed), so an
    // erase that blanks it must not lose that blank to the "newer side wins"
    // rule — two writes in the same millisecond tie, and a tie goes to `a`.
    ...(deleted ? { deleted: true, title: '' } : {}),
    messages: deleted ? [] : mergeMessages(a.messages, b.messages),
  };
}

/**
 * Merge `remote` (just read from the cloud) into `local` (this device's working
 * copy). Deterministic and symmetric — same contract as merge.ts `mergeFiles`.
 */
export function mergeChatHistoryFiles(
  local: ChatHistoryFile,
  remote: ChatHistoryFile,
  opts: { deviceId: string; now: string },
): ChatHistoryFile {
  const map = new Map<string, ChatFileConversation>();
  for (const conv of [...remote.conversations, ...local.conversations]) {
    const existing = map.get(conv.id);
    map.set(conv.id, existing ? mergeConversation(existing, conv) : conv);
  }

  return {
    // Spread both first so unknown/future top-level fields are preserved (H7).
    ...remote,
    ...local,
    schemaVersion: Math.max(local.schemaVersion, remote.schemaVersion),
    meta: {
      createdAt:
        local.meta.createdAt < remote.meta.createdAt ? local.meta.createdAt : remote.meta.createdAt,
      updatedAt: opts.now,
      lastDeviceId: opts.deviceId,
      lamport: Math.max(local.meta.lamport, remote.meta.lamport) + 1,
    },
    conversations: [...map.values()].sort((a, b) => cmpStr(a.id, b.id)),
  };
}
