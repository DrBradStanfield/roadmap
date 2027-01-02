import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';
import { HISTORY_MSG_LIMIT, RECENT_CONVERSATION_WINDOW_MS, PLATFORM_DISCORD } from './discord-bot-config.server';
import type { GuildMessage } from './discord-bot-messages.server';
import { askerTurns } from './chat-router-stage.server';

type ChatHistoryEntry = {
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
  is_fallback: boolean | null;
  failure_mode: string | null;
};

type ConversationLookup = { conversationId: string | null; history: ChatHistoryEntry[] };

// Dedup needs created_at, is_fallback and failure_mode. The model uses only role and content.
async function loadConversationHistory(conversationId: string): Promise<ChatHistoryEntry[]> {
  if (!supabaseAdmin) return [];

  const { data, error, status } = await supabaseAdmin
    .from('chat_messages')
    .select('role, content, created_at, is_fallback, failure_mode')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(HISTORY_MSG_LIMIT);

  if (error || !data) {
    console.warn('Discord: failed to load conversation history:', safeErrorFields(error, status));
    return [];
  }

  return data
    .reverse()
    .filter(r => r.role === 'user' || r.role === 'assistant')
    // Null content means a purged turn. Never send or match it as a blank turn.
    .filter(r => r.content !== null)
    .map(r => ({
      role: r.role as 'user' | 'assistant',
      content: r.content as string,
      created_at: r.created_at as string,
      is_fallback: r.is_fallback as boolean | null,
      failure_mode: r.failure_mode as string | null,
    }));
}

export async function loadConversationForReply(
  message: GuildMessage,
  authorDiscordId: string,
): Promise<ConversationLookup> {
  if (!supabaseAdmin) return { conversationId: null, history: [] };

  const refId = message.reference?.messageId;
  if (!refId) return { conversationId: null, history: [] };

  const { data: refMsg, error: refErr, status: refStatus } = await supabaseAdmin
    .from('chat_messages')
    .select('id, conversation_id')
    .eq('discord_message_id', refId)
    .maybeSingle();

  if (refErr) {
    console.warn('Discord: failed to look up reply-parent message:', safeErrorFields(refErr, refStatus));
    return { conversationId: null, history: [] };
  }
  if (!refMsg?.conversation_id) return { conversationId: null, history: [] };

  const conversationId = refMsg.conversation_id;
  const [convResult, history] = await Promise.all([
    supabaseAdmin
      .from('chat_conversations')
      .select('platform, external_id')
      .eq('id', conversationId)
      .maybeSingle(),
    loadConversationHistory(conversationId),
  ]);

  // Never send another Discord user's stored history to the model.
  const conv = convResult.data;
  if (convResult.error || !conv) return { conversationId: null, history: [] };
  if (conv.platform !== PLATFORM_DISCORD) return { conversationId: null, history: [] };
  if (conv.external_id !== authorDiscordId) return { conversationId: null, history: [] };

  return { conversationId, history };
}

// chat_conversations has no channel column. A user's turns in two channels
// can merge inside the recency window.
export async function loadRecentConversation(authorDiscordId: string): Promise<ConversationLookup> {
  if (!supabaseAdmin) return { conversationId: null, history: [] };

  const since = new Date(Date.now() - RECENT_CONVERSATION_WINDOW_MS).toISOString();
  const { data: conv, error: convErr, status: convStatus } = await supabaseAdmin
    .from('chat_conversations')
    .select('id')
    .eq('platform', PLATFORM_DISCORD)
    .eq('external_id', authorDiscordId)
    .gte('updated_at', since)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (convErr) {
    console.warn('Discord: recent-conversation lookup failed:', safeErrorFields(convErr, convStatus));
    return { conversationId: null, history: [] };
  }
  if (!conv) return { conversationId: null, history: [] };

  return { conversationId: conv.id, history: await loadConversationHistory(conv.id) };
}

// The answer sees all members. The router sees the asker's turns
// plus the first retained message if a user wrote it.
export async function loadThreadHistory(
  message: GuildMessage,
  botUserId: string,
): Promise<{ history: Array<{ role: 'user' | 'assistant'; content: string }>; routerHistory: Array<{ role: 'user'; content: string }> }> {
  const fetched = await message.channel.messages.fetch({
    limit: HISTORY_MSG_LIMIT,
    before: message.id,
  });

  const kept = [...fetched.values()]
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
    .filter(m => !m.author.bot || m.author.id === botUserId)
    .filter(m => m.content.length > 0);
  const opener = kept[0]?.author.id === botUserId ? undefined : kept[0];
  return {
    history: kept.map(m => ({
      role: (m.author.id === botUserId ? 'assistant' : 'user') as 'user' | 'assistant',
      content: m.content,
    })),
    routerHistory: askerTurns(opener?.content, opener ? kept.slice(1) : kept, m => m.author.id === message.author.id, m => m.content),
  };
}
