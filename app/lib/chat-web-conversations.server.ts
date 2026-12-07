/**
 * The web chat's stored conversations (app/routes/api.chat.ts): the ownership
 * check, the reads of a thread and of the list, the stored history a turn
 * runs on, and the delete. Every read goes through the caller's own client.
 */
import type { AdminApiContext } from '../shopify.server';
import type { SupabaseClient } from './supabase-client.server';
import { logAudit } from './supabase-identity.server';
import { getProfile } from './supabase-account.server';
import { reportChatError } from './chat-turn-io.server';
import { refreshSubscriptionIfStale } from './chat-customer-cache.server';
import type { DedupHistoryItem } from './chat-dedup.server';
import { PURGED_TEXT, clearConversationMatchEvents } from './chat-purge-cron.server';

export interface AuthResult {
  client: SupabaseClient | null;
  userId: string;
  customerId: string | null;
  admin: AdminApiContext | null | undefined;
  isGuest: boolean;
  sessionToken?: string;
}

// A guest's 404 hands back its session, which a changed IP may just have
// minted, so the client's one resend reuses it (US-15 AC6a).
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

/** GET with a conversationId: the ownership check, then the thread. */
export async function loadMessages(auth: AuthResult, conversationId: string): Promise<Response> {
  const parentFailure = await checkConversationParent(auth, conversationId);
  if (parentFailure) return parentFailure;
  const { data, error } = await auth.client!
    .from('chat_messages')
    .select('id, role, content, created_at')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) {
    reportChatError('Chat: Failed to load messages');
    return Response.json({ success: false, error: 'Failed to load messages' }, { status: 500 });
  }

  return Response.json({
    success: true,
    // A turn past the 30-day window keeps its place in the thread but not
    // its words (US-15 AC8, chat-purge-cron.server.ts).
    messages: (data ?? []).map((m: { id: string; role: string; content: string | null; created_at: string }) => ({
      id: m.id,
      role: m.role,
      content: m.content ?? PURGED_TEXT,
      createdAt: m.created_at,
    })),
    ...(auth.isGuest ? { sessionToken: auth.sessionToken } : {}),
  });
}

/** GET with no conversationId: the caller's 50 latest conversations. */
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

  // Off the response path: load profile + refresh subscription plan from
  // Shopify tags at most once per 24h. Guest requests have no profile to refresh.
  if (!auth.isGuest && auth.customerId) {
    const customerId = auth.customerId;
    (async () => {
      const profile = await getProfile(auth.client!);
      if (!profile) return;
      await refreshSubscriptionIfStale(
        { admin: auth.admin, customerId, userId: auth.userId },
        profile,
      );
    })().catch(() => {
      reportChatError('Chat: Subscription refresh failed');
    });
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

/** DELETE: the ownership check, the delete, then the match rows blanked. */
export async function deleteConversation(auth: AuthResult, conversationId: string): Promise<Response> {
  const parentFailure = await checkConversationParent(auth, conversationId);
  if (parentFailure) return parentFailure;
  const { error } = await auth.client!
    .from('chat_conversations')
    .delete()
    .eq('id', conversationId)
    .eq('user_id', auth.userId);

  if (error) {
    reportChatError('Chat: Failed to delete conversation');
    return Response.json({ success: false, error: 'Failed to delete' }, { status: 500 });
  }

  // US-15 AC44: blank the conversation's router rows too, through the
  // service role (the user's client has no UPDATE grant on that table),
  // filtered by this user. A failure is reported and the delete stands:
  // the archive step also skips a question whose conversation is gone.
  try {
    await clearConversationMatchEvents(conversationId, auth.userId);
  } catch {
    reportChatError('Chat: Failed to clear match events');
  }

  logAudit(auth.userId, 'CHAT_CONVERSATION_DELETED', 'chat', conversationId);
  return Response.json({ success: true });
}

/** A stored conversation's history for the turn; run only after the ownership check passed. */
export async function readStoredHistory(auth: AuthResult, conversationId: string): Promise<DedupHistoryItem[]> {
  const { data: historyRows, error: historyError } = await auth.client!
    .from('chat_messages')
    .select('role, content, created_at, is_fallback, failure_mode')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (historyError) reportChatError('Chat: Failed to load conversation history');
  // Purged turns are gone, not empty: send the model only the words that
  // are still there, and never dedup against a blank (US-15 AC8).
  const live = (historyRows ?? []).filter(
    (m: { content: string | null }) => m.content !== null,
  ) as DedupHistoryItem[];
  // The purge is per row, so on the one tick where the cutoff falls between
  // a question and its reply the history could open on an assistant turn.
  // Start it at the first user turn, as readClientHistory does.
  return live.slice(Math.max(0, live.findIndex((m) => m.role === 'user')));
}
