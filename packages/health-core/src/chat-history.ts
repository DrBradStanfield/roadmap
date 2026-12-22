import { asArray, isObject, SchemaTooNewError } from './migrate';
import { cmpStr } from './merge';
import { eraseLater } from './erase-identity';

export const CHAT_HISTORY_SCHEMA_VERSION = 1;

/** Newest conversations kept on write. */
export const CHAT_HISTORY_MAX_CONVERSATIONS = 50;
/** Prior turns a chat request carries. */
export const MAX_HISTORY_MESSAGES = 20;
/** Keep this at least as high as the message limit so pasted questions fit. */
export const MAX_HISTORY_TURN_CHARS = 8000;

/** `n` counts UTF-16 code units. Never split a surrogate pair. */
export function cutText(s: string, n: number): string {
  const cut = s.slice(0, n);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

/** Messages are immutable per id. Merge keeps only the first copy. */
export interface ChatFileMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string; // ISO
  /** Fallback or refusal assistant turn, never re-served. Set once at write. */
  isFallback?: true;
  /** 'left' means the reply arrived after switching conversations. No edits applied.
   *  Set once at write. Preserve unknown strings but never display them. */
  notSaved?: string;
}

export interface ChatFileConversation {
  id: string;
  title: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO time of last message or edit. Later wins for live titles.
  /** Monotonic tombstone: once true on any device, true everywhere forever. */
  deleted?: boolean;
  /** The record's erase identity (`eraseIdentityOf`) at the first question.
   *  Set once at creation; merge keeps the earlier. */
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

/** Untrusted cloud input. Refuse to migrate files from a newer schema. */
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
      // Keep future fields on valid turns. Malformed turns disappear on the next save.
      messages: asArray<unknown>(c.messages).filter((m): m is ChatFileMessage =>
        isObject(m) && typeof m.id === 'string' && m.id.length > 0 &&
        (m.role === 'user' || m.role === 'assistant') &&
        typeof m.content === 'string' && typeof m.createdAt === 'string')
        .map((m) => {
          if (!('notSaved' in m) || typeof m.notSaved === 'string') return m;
          const kept = { ...m };
          delete kept.notSaved;
          return kept;
        }),
    }));

  return {
    // Spread raw first so unknown top-level fields survive a round-trip.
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

export function mergeMessages(a: ChatFileMessage[], b: ChatFileMessage[]): ChatFileMessage[] {
  const map = new Map<string, ChatFileMessage>();
  for (const m of [...a, ...b]) {
    if (!map.has(m.id)) map.set(m.id, m);
  }
  // A question and answer share a timestamp. Put the question first even when its id sorts last.
  const rank = (m: ChatFileMessage) => (m.role === 'user' ? 0 : 1);
  return [...map.values()].sort(
    (x, y) => cmpStr(x.createdAt, y.createdAt) || rank(x) - rank(y) || cmpStr(x.id, y.id),
  );
}

/** Earlier by erase order, breaking ties by string so merge stays commutative. */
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
    // Preserve unknown per-conversation fields from the newer side.
    ...newer,
    createdAt: a.createdAt <= b.createdAt ? a.createdAt : b.createdAt,
    // Keep under even on a tombstone.
    ...(under === undefined ? {} : { under }),
    // Tombstones drop messages and title (user's own words). Set after `...newer`
    // so a same-millisecond tie never restores the title.
    ...(deleted ? { deleted: true, title: '' } : {}),
    messages: deleted ? [] : mergeMessages(a.messages, b.messages),
  };
}

/** A tombstone present on only one side must already have an empty title and no messages. */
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
    // Spread both first so unknown top-level fields survive.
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
