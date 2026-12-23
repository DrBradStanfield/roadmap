import * as Sentry from '@sentry/react-router';
import { PLATFORM_DISCORD } from './discord-bot-config.server';
import { errorKind, errorTag, type GuildMessage } from './discord-bot-messages.server';

export type SentChunk = { id: string; text: string };

/** `stoppedAt` is the 0-based index of the chunk that failed. */
export type SendResult =
  | { kind: 'all-sent'; sent: SentChunk[] }
  | { kind: 'partial'; sent: SentChunk[]; stoppedAt: number }
  | { kind: 'none-sent' };

export type PostChunk = (text: string, index: number) => Promise<string | null>;

export const CUT_OFF_NOTICE = 'This answer was cut off. Please ask again.';

// DiscordAPIError keeps the body it sent. Never log or send the error object or chunk text to Sentry.
// Use fixed words, tags and the checked error code or name.
function reportSendFailure(what: string, chunk: 'first' | 'later' | 'notice', err: unknown): void {
  console.error(`${what}:`, errorKind(err));
  Sentry.captureMessage(what, { level: 'error', tags: { platform: PLATFORM_DISCORD, subsystem: 'send', chunk, code: errorTag(err) } });
}

// Never retry here. discord.js already retries 429, 5xx and network faults, and posted chunks are public.
export async function sendChunks(post: PostChunk, chunks: string[]): Promise<SendResult> {
  const sent: SentChunk[] = [];
  for (const [i, text] of chunks.entries()) {
    let id: string | null;
    try {
      id = await post(text, i);
    } catch (err) {
      reportSendFailure('Discord: chunk send failed', i === 0 ? 'first' : 'later', err);
      id = null;
    }
    if (id === null) return i === 0 ? { kind: 'none-sent' } : { kind: 'partial', sent, stoppedAt: i };
    sent.push({ id, text });
  }
  return { kind: 'all-sent', sent };
}

export function discordPoster(message: GuildMessage): PostChunk {
  return async (text, index) => {
    if (index === 0) {
      return (await message.reply({ content: `<@${message.author.id}> ${text}`, allowedMentions: { repliedUser: false, users: [message.author.id] } })).id;
    }
    if (!(message.channel.isTextBased() && 'send' in message.channel)) {
      console.error('Discord: chunk send failed: channel has no send');
      Sentry.captureMessage('Discord: channel has no send', { level: 'warning', tags: { platform: PLATFORM_DISCORD, subsystem: 'send', chunk: 'later' } });
      return null;
    }
    return (await message.channel.send({ content: text, allowedMentions: { parse: [] } })).id;
  };
}

export async function sendAnswer(message: GuildMessage, chunks: string[]): Promise<SendResult> {
  const result = await sendChunks(discordPoster(message), chunks);
  if (result.kind === 'partial') {
    try {
      await message.reply({ content: CUT_OFF_NOTICE, allowedMentions: { repliedUser: false } });
    } catch (err) {
      reportSendFailure('Discord: cut-off notice failed', 'notice', err);
    }
  }
  return result;
}

// Pass consecutive chunks from the start of this answer, in order, or the stored prefix may be wrong.
// Joining them loses the separators that splitForDiscord trims.
export function sentText(content: string, sent: SentChunk[]): string {
  let end = 0;
  for (const { text } of sent) {
    const at = content.indexOf(text, end);
    if (at < 0) throw new Error('Discord: sent chunk not found in the answer');
    end = at + text.length;
  }
  return content.slice(0, end);
}
