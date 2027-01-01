import type { AdminApiContext } from '../shopify.server';
import type { SupabaseClient } from './supabase-client.server';
import { logAudit } from './supabase-identity.server';
import { reportChatError } from './chat-turn-io.server';
import type { DedupHistoryItem } from './chat-dedup.server';
import { PURGED_TEXT, clearConversationMatchEvents } from './chat-purge-cron.server';

export interface AuthResult {
  // Every read must use the caller’s own client.
  client: SupabaseClient | null;
  userId: string;
  customerId: string | null;
  admin: AdminApiContext | null | undefined;
  isGuest: boolean;
  sessionToken?: string;
}

// A changed IP may have minted a new guest session. Return its token on 404 for the resend.
export const conversationNotFound = (auth?: AuthResult) => Response.json({
  success: false, error: 'Conversation not found',
  ...(auth?.isGuest ? { sessionToken: auth.sessionToken, isGuest: true } : {}),
}, { status: 404 });

export async function checkConversationParent(auth: AuthResult, conversationId: string): Promise<Response | null> {
  const { data: parent, error } = await auth.client!
    .from('chat_conversations')
    .select('id')
    .eq('id', conversationId)
    .eq('user_id', auth.userId)
    .maybeSingle();
  if (error) {
    reportChatError('Chat: Failed to check conversation');
    return Response.json({ success: false, error: 'Failed to check conversation' }, { status: 500 });
  }
  return parent ? null : conversationNotFound(auth);
}

// Supabase answers at most 1,000 rows per request by default.
const TRANSCRIPT_PAGE = 1000;
// 200 rows fill the model's 8,000-token history when they average 160 characters.
const HISTORY_ROWS = 200;

type TranscriptRow = { id: string; role: string; content: string | null; created_at: string };

// The count ends the read. A server row cap can make any page short.
async function readTranscript(auth: AuthResult, conversationId: string): Promise<TranscriptRow[] | null> {
  const rows: TranscriptRow[] = [];
  for (;;) {
    const { data, error, count } = await auth.client!
      .from('chat_messages')
      .select('id, role, content, created_at', { count: 'exact' })
      .eq('conversation_id', conversationId)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .range(rows.length, rows.length + TRANSCRIPT_PAGE - 1);
    if (error) return null;
    rows.push(...(data ?? []));
    if (!data?.length || rows.length >= (count ?? 0)) return rows;
  }
}

export async function loadMessages(auth: AuthResult, conversationId: string): Promise<Response> {
  const parentFailure = await checkConversationParent(auth, conversationId);
  if (parentFailure) return parentFailure;
  const rows = await readTranscript(auth, conversationId);
  if (!rows) {
    reportChatError('Chat: Failed to load messages');
    return Response.json({ success: false, error: 'Failed to load messages' }, { status: 500 });
  }

  return Response.json({
    success: true,
    messages: rows.map((m) => ({
      id: m.id,
      role: m.role,
      // A turn past the 30-day window keeps its place in the thread but loses its words.
      content: m.content ?? PURGED_TEXT,
      createdAt: m.created_at,
    })),
    ...(auth.isGuest ? { sessionToken: auth.sessionToken } : {}),
  });
}

export async function listConversations(auth: AuthResult): Promise<Response> {
  const { data: convData, error: convError } = await auth.client!
    .from('chat_conversations')
    .select('id, title, created_at, updated_at')
    .order('updated_at', { ascending: false })
    .limit(50);

  if (convError) {
    reportChatError('Chat: Failed to list conversations');
    return Response.json({ success: false, error: 'Failed to load conversations' }, { status: 500 });
  }

  return Response.json({
    success: true,
    conversations: (convData ?? []).map((c: { id: string; title: string; created_at: string; updated_at: string }) => ({
      id: c.id,
      title: c.title,
      updatedAt: c.updated_at,
      createdAt: c.created_at,
    })),
    ...(auth.isGuest ? { sessionToken: auth.sessionToken, isGuest: true } : {}),
  });
}

/** Reads this person's own row back once after a write that ended in an error: its write may still have landed.
 *  1 = there, 0 = not there. Null = not known, so never read it as an answer. */
export async function countOwnRow(auth: AuthResult, table: 'chat_conversations' | 'chat_messages', id: string): Promise<number | null> {
  // The count is set only by a real answer from the database. supabase-js gives an empty 404 no error and no rows.
  const { count } = await auth.client!
    .from(table)
    .select('id', { count: 'exact', head: true })
    .eq('id', id)
    .eq('user_id', auth.userId)
    .retry(false);
  return count;
}

export async function deleteConversation(auth: AuthResult, conversationId: string): Promise<Response> {
  const parentFailure = await checkConversationParent(auth, conversationId);
  if (parentFailure) return parentFailure;
  const { error } = await auth.client!
    .from('chat_conversations')
    .delete()
    .eq('id', conversationId)
    .eq('user_id', auth.userId);

  if (error && (await countOwnRow(auth, 'chat_conversations', conversationId)) !== 0) {
    reportChatError('Chat: Failed to delete conversation');
    return Response.json({ success: false, error: 'Failed to delete' }, { status: 500 });
  }

  // The user's client has no UPDATE grant on match events. Filter service-role updates by this user.
  // If clearing fails, the delete stands. The archive skips deleted conversations.
  try {
    await clearConversationMatchEvents(conversationId, auth.userId);
  } catch {
    reportChatError('Chat: Failed to clear match events');
  }

  logAudit(auth.userId, 'CHAT_CONVERSATION_DELETED', 'chat', conversationId);
  return Response.json({ success: true });
}

/** Run only after the ownership check has passed. Null = not read, so never answer as if the chat were empty. */
export async function readStoredHistory(auth: AuthResult, conversationId: string): Promise<DedupHistoryItem[] | null> {
  const stored = () => auth.client!
    .from('chat_messages')
    .select('id, role, content, created_at, is_fallback, failure_mode')
    .eq('conversation_id', conversationId);
  const { data: newest, error: historyError } = await stored()
    .order('created_at', { ascending: false }).order('id', { ascending: false })
    .limit(HISTORY_ROWS);
  if (historyError || !newest) {
    reportChatError('Chat: Failed to load conversation history');
    return null;
  }
  const rows = [...newest].reverse();
  // The model, the classifier and the router all read the conversation's first question.
  if (rows.length === HISTORY_ROWS) {
    const { data: opener, error: openerError } = await stored()
      .eq('role', 'user').not('content', 'is', null)
      .order('created_at', { ascending: true }).order('id', { ascending: true })
      .limit(1);
    if (openerError) reportChatError('Chat: Failed to load conversation history');
    rows.unshift(...(opener ?? []).filter((o) => !rows.some((r) => r.id === o.id)));
  }
  // Keep purged turns out of model history and dedup.
  const live = rows.filter((m) => m.content !== null) as DedupHistoryItem[];
  // Per-row purge can leave a leading reply. Start at the first user turn if one remains.
  return live.slice(Math.max(0, live.findIndex((m) => m.role === 'user')));
}
