/**
 * The rows a web chat turn writes (app/routes/api.chat.ts): the conversation
 * and question rows before the model call, which fail the turn, and the
 * answer, timestamp, match-event and audit rows after it, fire-and-forget.
 * What each surface keeps: chat-retention.ts.
 */
import type { AuthResult } from './chat-web-conversations.server';
import type { Retention } from './chat-retention';
import { generateTitle } from './chat.server';
import type { ChatCompletionResult } from './chat-completion-result.server';
import { redactForWidget, type MatchEventRow } from './chat-router.server';
import { answerRow } from './chat-persist.server';
import { reportChatError } from './chat-turn-io.server';
import { logAudit } from './supabase-identity.server';

/** The turn's conversation id, after its conversation and question rows; or the failure to answer. */
export async function openTurnRows(auth: AuthResult, retention: Retention, conversationId: string | null | undefined, message: string): Promise<{ conversationId: string } | { failure: { status: number; reply: object } }> {
  // Create or validate conversation. A widget conversation exists only in the
  // user's file; the id here is a grouping key for its telemetry rows.
  let activeConversationId = conversationId;
  if (!activeConversationId && retention !== 'transcript') activeConversationId = crypto.randomUUID();
  if (!activeConversationId) {
    const title = generateTitle(message);
    const { data: conv, error: convError } = await auth.client!
      .from('chat_conversations')
      .insert({ user_id: auth.userId, title })
      .select('id')
      .single();

    if (convError || !conv) {
      reportChatError('Chat: Failed to create conversation');
      return { failure: { status: 500, reply: { success: false, error: 'Failed to create conversation' } } };
    }
    activeConversationId = conv.id;
  }

  // Insert user message (history already loaded above for existing convs)
  if (retention === 'transcript') {
    const { error: userMsgError } = await auth.client!
      .from('chat_messages')
      .insert({
        conversation_id: activeConversationId,
        user_id: auth.userId,
        role: 'user',
        content: message,
      });

    if (userMsgError) {
      reportChatError('Chat: Failed to save user message');
      return { failure: { status: 500, reply: { success: false, error: 'Failed to save message' } } };
    }
  }
  return { conversationId: activeConversationId as string };
}

/** The answered turn's rows, fire-and-forget; none on the app's turn (D9). */
export function writeTurnRows(t: {
  auth: AuthResult;
  retention: Retention;
  matchEvent: MatchEventRow;
  assistantMessageId: string | null;
  activeConversationId: string;
  completion: ChatCompletionResult;
}): void {
  const { auth, retention, matchEvent, assistantMessageId, activeConversationId, completion } = t;
  const logMatchEvent = () => Promise.resolve(auth.client!
    .from('chat_match_events')
    .insert(retention !== 'transcript' ? redactForWidget(matchEvent) : matchEvent)
    .then(({ error: matchError }: { error: { message: string } | null }) => {
      if (matchError) {
        reportChatError('Chat: Match-event insert failed');
      }
    })).catch(() => reportChatError('Chat: Match-event insert failed'));

  if (retention === 'none') {
    // D9: the app's turn leaves no row on the server.
  } else if (retention === 'question-rows') {
    logMatchEvent();
  } else {
    // Fire-and-forget: save the assistant message, then log the match event
    // once its message_id names a row that exists.
    Promise.resolve(auth.client!
      .from('chat_messages')
      .insert(answerRow({
        id: assistantMessageId,
        conversationId: activeConversationId,
        userId: auth.userId,
        content: completion.content,
        completion,
      }))
      .then(({ error: msgError }: { error: { message: string } | null }) => {
        if (msgError) {
          reportChatError('Chat: Failed to save assistant message');
          return;
        }
        logMatchEvent();
      })).catch(() => reportChatError('Chat: Failed to save assistant message'));

    Promise.resolve(auth.client!
      .from('chat_conversations')
      .update({ updated_at: new Date().toISOString() })
      .eq('id', activeConversationId)
      .then(({ error: tsError }: { error: { message: string } | null }) => {
        if (tsError) {
          reportChatError('Chat: Failed to update conversation timestamp');
        }
      })).catch(() => reportChatError('Chat: Failed to update conversation timestamp'));
  }

  if (retention !== 'none') logAudit(auth.userId, 'CHAT_MESSAGE', 'chat', activeConversationId, {
    cacheRead: completion.usage.cacheReadTokens,
    cacheCreation: completion.usage.cacheCreationTokens,
  });
}
