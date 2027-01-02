import * as Sentry from '@sentry/react-router';
import { generateTitle } from './chat.server';
import type { RouterResult } from './chat-router.server';
import { matchEventRow, matchEventText, answerRow } from './chat-persist.server';
import { supabaseAdmin } from './supabase-client.server';
import { safeErrorFields } from './safe-error-fields.server';
import { DISCORD_BOT_PROFILE_ID, PLATFORM_DISCORD } from './discord-bot-config.server';

interface PersistParams {
  conversationId: string | null;
  authorId: string;
  userMessage: string;
  userDiscordMessageId: string;
  assistantContent: string;
  /** Only the match event is stored for SPAM, so it never enters history or continuity. */
  silent?: boolean;
  assistantDiscordMessageIds: string[];
  usage: { inputTokens: number; outputTokens: number; cacheCreationTokens: number; cacheReadTokens: number };
  isFallback: boolean;
  failureMode?: string;
  errorDetail?: string;
  model?: string;
  /** Null on SKIP when the router never ran. */
  routerResult: RouterResult | null;
  /** Router picks replaced by their masters, and masters loaded reduced. */
  replaced?: string[];
  reduced?: string[];
  classifier: { classification: string };
  contextFirst?: string;
  contextRecent: string[];
}

// Older Discord rows may have the wrong model. Do not trust their `model` column.
export async function persistConversation(p: PersistParams): Promise<void> {
  if (!supabaseAdmin || !DISCORD_BOT_PROFILE_ID) return;

  let conversationId = p.conversationId;

  if (!conversationId && !p.silent) {
    const title = generateTitle(p.userMessage);
    const { data: conv, error: convErr, status: convStatus } = await supabaseAdmin
      .from('chat_conversations')
      .insert({
        user_id: DISCORD_BOT_PROFILE_ID,
        title,
        platform: PLATFORM_DISCORD,
        external_id: p.authorId,
      })
      .select('id')
      .single();
    if (convErr || !conv) {
      Sentry.captureException(new Error('Discord: failed to create conversation'), {
        tags: { platform: PLATFORM_DISCORD },
        extra: { dbError: safeErrorFields(convErr, convStatus) },
      });
      return;
    }
    conversationId = conv.id;
  }

  // Save the user message first to keep the thread in chronological order.
  const { error: userErr, status: userStatus } = p.silent ? { error: null, status: 0 } : await supabaseAdmin
    .from('chat_messages')
    .insert({
      conversation_id: conversationId,
      user_id: DISCORD_BOT_PROFILE_ID,
      role: 'user',
      content: p.userMessage,
      discord_message_id: p.userDiscordMessageId,
    });
  if (userErr) {
    Sentry.captureException(new Error('Discord: failed to save user message'), {
      tags: { platform: PLATFORM_DISCORD },
      extra: { dbError: safeErrorFields(userErr, userStatus), conversationId },
    });
  }

  // Replies to the first Discord message find this conversation via discord_message_id.
  const firstSentId = p.assistantDiscordMessageIds[0] ?? null;
  const assistantMessageId = p.silent ? null : crypto.randomUUID();
  const { error: asstErr, status: asstStatus } = !assistantMessageId ? { error: null, status: 0 } : await supabaseAdmin
    .from('chat_messages')
    .insert(answerRow({
      id: assistantMessageId,
      conversationId,
      userId: DISCORD_BOT_PROFILE_ID,
      content: p.assistantContent,
      completion: p,
      discordMessageId: firstSentId,
    }));
  if (asstErr) {
    Sentry.captureException(new Error('Discord: failed to save assistant message'), {
      tags: { platform: PLATFORM_DISCORD },
      extra: { dbError: safeErrorFields(asstErr, asstStatus), conversationId },
    });
    return;
  }

  // When the match event points to an assistant row, save that row first.
  const { error: evtErr, status: evtStatus } = await supabaseAdmin
    .from('chat_match_events')
    .insert(matchEventRow({
      messageId: assistantMessageId,
      conversationId,
      userId: DISCORD_BOT_PROFILE_ID,
      question: p.userMessage,
      platform: PLATFORM_DISCORD,
      context: {
        first: p.contextFirst != null ? matchEventText(p.contextFirst) : null,
        recent: p.contextRecent.map(matchEventText),
      },
      replaced: p.replaced,
      reduced: p.reduced,
      routerResult: p.routerResult,
      classification: p.classifier.classification,
      isFallback: p.isFallback,
      failureMode: p.failureMode,
    }));
  if (evtErr) {
    Sentry.captureException(new Error('Discord: match-event insert failed'), {
      tags: { platform: PLATFORM_DISCORD },
      extra: { dbError: safeErrorFields(evtErr, evtStatus), messageId: assistantMessageId },
    });
  }

  // A silent turn must not extend the 30-minute continuity window.
  if (!p.silent) await supabaseAdmin
    .from('chat_conversations')
    .update({ updated_at: new Date().toISOString() })
    .eq('id', conversationId);
}
