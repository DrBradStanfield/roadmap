import type { Message, OmitPartialGroupDMChannel } from 'discord.js';
import { DISCORD_EXCLUDED_CHANNEL_IDS } from './discord-bot-config.server';

export type GuildMessage = OmitPartialGroupDMChannel<Message<boolean>>;

/** In Discord, a thread's parentId is its channel, while a plain channel's parentId is its category. */
export function isExcludedChannel(message: GuildMessage): boolean {
  if (DISCORD_EXCLUDED_CHANNEL_IDS.has(message.channelId)) return true;
  const parentId = message.channel.isThread() ? message.channel.parentId : null;
  return parentId != null && DISCORD_EXCLUDED_CHANNEL_IDS.has(parentId);
}

// Restrict codes and names to keep free text out of logs and Sentry.
// discord.js uses brackets in DiscordAPIError[50013].
const shaped = (value: string): string => (/^[\w[\]-]{1,40}$/.test(value) ? value : 'unknown');

function shapedCode(code: unknown): string | undefined {
  return typeof code === 'number' || typeof code === 'string' ? shaped(String(code)) : undefined;
}

/** Never log the error itself: discord.js attaches the sent body on requestBody,
 *  so logging err leaks the reply and asker mention to host logs. */
export function errorKind(err: unknown): string {
  const { name, code, status } = (err ?? {}) as { name?: unknown; code?: unknown; status?: unknown };
  return [typeof name === 'string' ? shaped(name) : undefined, shapedCode(code), typeof status === 'number' ? status : undefined]
    .filter((v) => v !== undefined).join(' ') || 'unknown';
}

export function errorTag(err: unknown): string {
  const { name, code } = (err ?? {}) as { name?: unknown; code?: unknown };
  return shapedCode(code) ?? (typeof name === 'string' ? shaped(name) : 'unknown');
}

/** Sent to Sentry in place of the caught error so its message, stack, cause and properties are never leaked. */
export class DiscordHandleError extends Error {
  constructor() { super('Discord: handleMessage failed'); }
}
DiscordHandleError.prototype.name = 'DiscordHandleError';

export async function safeReply(message: GuildMessage, text: string): Promise<void> {
  try {
    await message.reply({ content: text, allowedMentions: { repliedUser: false } });
  } catch { /* Swallow so reply errors do not re-enter Sentry. */ }
}

export async function getRepliedToUsers(
  message: GuildMessage,
  userIds: readonly (string | undefined)[],
): Promise<Set<string>> {
  const result = new Set<string>();
  const refId = message.reference?.messageId;
  if (!refId) return result;
  try {
    const referenced = await message.channel.messages.fetch(refId);
    const authorId = referenced.author.id;
    for (const id of userIds) {
      if (id && id === authorId) result.add(id);
    }
  } catch {
  }
  return result;
}

export function stripBotMention(content: string, botUserId: string): string {
  return content
    .replace(new RegExp(`<@!?${botUserId}>`, 'g'), '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitForDiscord(content: string, max: number): string[] {
  if (content.length <= max) return [content];

  const chunks: string[] = [];
  let remaining = content;

  while (remaining.length > max) {
    const slice = remaining.slice(0, max);

    let cut = slice.lastIndexOf('\n\n');
    if (cut < max * 0.4) {
      const sentenceCut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
      if (sentenceCut > max * 0.4) cut = sentenceCut + 1;
    }
    if (cut < max * 0.4) {
      const spaceCut = slice.lastIndexOf(' ');
      if (spaceCut > max * 0.4) cut = spaceCut;
    }
    if (cut < max * 0.4) cut = max;

    chunks.push(remaining.slice(0, cut).trimEnd());
    remaining = remaining.slice(cut).trimStart();
  }
  if (remaining.length > 0) chunks.push(remaining);
  return chunks;
}
