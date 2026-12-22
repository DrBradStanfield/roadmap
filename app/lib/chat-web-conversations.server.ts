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
    messages: (data ?? []).map((m: { id: string; role: string; content: string | null; created_at: string }) => ({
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

/** Run only after the ownership check has passed. */
export async function readStoredHistory(auth: AuthResult, conversationId: string): Promise<DedupHistoryItem[]> {
  const { data: historyRows, error: historyError } = await auth.client!
    .from('chat_messages')
    .select('role, content, created_at, is_fallback, failure_mode')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });
  if (historyError) reportChatError('Chat: Failed to load conversation history');
  // Keep purged turns out of model history and dedup.
  const live = (historyRows ?? []).filter(
    (m: { content: string | null }) => m.content !== null,
  ) as DedupHistoryItem[];
  // Per-row purge can leave a leading reply. Start at the first user turn if one remains.
  return live.slice(Math.max(0, live.findIndex((m) => m.role === 'user')));
}
