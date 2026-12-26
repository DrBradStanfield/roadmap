import {
  Client,
  DiscordjsErrorCodes,
  Events,
  GatewayIntentBits,
  Partials,
  SimpleShardingStrategy,
} from 'discord.js';
import * as Sentry from '@sentry/react-router';
import { platformChatCompletion } from './platform-chat.server';
import { claimChatTurn } from './chat-dedup.server';
import { sleep } from './cron-helpers.server';
import { reportChatFallback } from './chat.server';
import { chatDocs } from './chat-system-prompt.server';
import { cutText } from '../../packages/health-core/src/chat-history';
import { supabaseAdmin } from './supabase-client.server';
import { createRateLimiter } from './rate-limiter';
import type { PlainKey } from './ip-key.server';
import {
  DISCORD_BOT_TOKEN,
  DISCORD_GUILD_ID,
  DISCORD_BRAD_USER_ID,
  DISCORD_BOT_PROFILE_ID,
  DISCORD_DEDICATED_AI_CHANNEL_ID,
  DISCORD_MAX_MESSAGE_CHARS,
  DISCORD_SPLIT_CHARS,
  USER_RATE_LIMIT_MAX,
  USER_RATE_LIMIT_WINDOW_MS,
  USER_RATE_LIMIT_CLEANUP_MS,
  USER_COOLDOWN_MS,
  CONCURRENCY_LIMIT,
  QUEUE_MAX_DEPTH,
  PLATFORM_DISCORD,
  SIGN_IN_RETRY_WAITS_MS,
} from './discord-bot-config.server';
import {
  type GuildMessage,
  isExcludedChannel,
  errorKind,
  errorTag,
  DiscordHandleError,
  safeReply,
  getRepliedToUsers,
  stripBotMention,
  splitForDiscord,
} from './discord-bot-messages.server';
import {
  loadConversationForReply,
  loadRecentConversation,
  loadThreadHistory,
} from './discord-bot-history.server';
import { persistConversation } from './discord-bot-persist.server';
import { sendAnswer, sentText } from './discord-bot-send.server';
import { safeErrorFields } from './safe-error-fields.server';

const ERROR_REPLY = 'Something went wrong on my end. Please try again in a moment.';

let client: Client | null = null;
let isRunning = false;
let signInTimer: NodeJS.Timeout | undefined;
let activeLlmCalls = 0;
let waitingLlmCalls = 0;
const checkUserRateLimit = createRateLimiter<PlainKey>(
  USER_RATE_LIMIT_MAX,
  USER_RATE_LIMIT_WINDOW_MS,
  USER_RATE_LIMIT_CLEANUP_MS,
  { name: 'discord replies per user' },
);
const checkUserCooldown = createRateLimiter<PlainKey>(1, USER_COOLDOWN_MS, 5 * 60_000, { name: 'discord cooldown per user' });

export function startDiscordBot(): void {
  if (isRunning) {
    console.log('Discord bot already running — skip start');
    return;
  }

  if (!DISCORD_BOT_TOKEN) {
    console.log('Discord bot: DISCORD_BOT_TOKEN not set — bot disabled');
    return;
  }

  const docs = chatDocs();
  if (docs.kind === 'missing') {
    console.warn(`Discord bot: chat docs missing (${docs.files.join(', ')}) — bot disabled`);
    return;
  }

  // Dev hot reloads can spawn duplicate WebSocket connections.
  if (!process.env.FLY_APP_NAME && process.env.DISCORD_FORCE_START !== 'true') {
    console.log('Discord bot: not on Fly.io and DISCORD_FORCE_START != "true" — skipping');
    return;
  }

  if (!DISCORD_GUILD_ID) {
    console.warn('Discord bot: DISCORD_GUILD_ID not set — bot disabled');
    return;
  }

  if (!DISCORD_BOT_PROFILE_ID) {
    console.warn('Discord bot: DISCORD_BOT_PROFILE_ID not set — bot disabled (run the manual Supabase setup step)');
    return;
  }

  if (!supabaseAdmin) {
    console.warn('Discord bot: supabaseAdmin not configured — bot disabled');
    return;
  }

  isRunning = true;
  signIn(0);
}

function signIn(attempt: number): void {
  const bot: Client = client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Message, Partials.Channel],
    // discord.js can reconnect a client it has closed. It reads the session before each connection, so a client that is not the current one waits there for good.
    ws: { buildStrategy: (manager) => {
      const { retrieveSessionInfo } = manager.options;
      manager.options.retrieveSessionInfo = (id) => client === bot ? retrieveSessionInfo(id) : new Promise(() => undefined);
      return new SimpleShardingStrategy(manager);
    } },
  });

  client.once(Events.ClientReady, (c) => {
    console.log(`Discord bot ready as ${c.user.tag}`);
  });

  client.on(Events.MessageCreate, (message) => {
    // Fixed message only: never log or send the raw error.
    handleMessage(message).catch(() => {
      console.error('Discord message handler error: catch failed');
      Sentry.captureException(new DiscordHandleError(), { level: 'error', fingerprint: ['discord-handle', 'catch-failed', 'catch'],
        tags: { platform: PLATFORM_DISCORD, subsystem: 'handle', code: 'catch-failed', stage: 'catch' } });
    });
  });

  client.on(Events.Error, (err) => {
    console.error('Discord client error:', safeErrorFields(err));
    Sentry.captureException(err, { tags: { platform: PLATFORM_DISCORD } });
  });

  // discord.js emits this for the closes Discord allows no reconnect after, such as 4004 for a refused token.
  let refused = false;
  bot.once(Events.ShardDisconnect, () => { refused = true; });

  bot.login(DISCORD_BOT_TOKEN).catch((err) => {
    console.error('Discord login failed:', safeErrorFields(err));
    if (client !== bot) return; // stopped during the try
    refused ||= err?.code === DiscordjsErrorCodes.TokenInvalid;
    const wait = refused ? undefined : SIGN_IN_RETRY_WAITS_MS[attempt];
    if (attempt === 0 || wait === undefined) {
      Sentry.captureException(err, { tags: { platform: PLATFORM_DISCORD, sign_in: wait === undefined ? 'gave_up' : 'retrying' } });
    }
    client = null;
    if (wait === undefined) isRunning = false;
    else signInTimer = setTimeout(signIn, wait, attempt + 1);
  });
}

export function stopDiscordBot(): void {
  clearTimeout(signInTimer);
  if (!client) {
    isRunning = false;
    return;
  }
  try {
    client.destroy();
    console.log('Discord bot stopped');
  } catch (err) {
    console.error('Discord destroy error:', safeErrorFields(err));
  }
  client = null;
  isRunning = false;
}

async function handleMessage(message: GuildMessage): Promise<void> {
  if (message.author.bot) return;
  if (message.guild?.id !== DISCORD_GUILD_ID) return;
  if (message.system) return;
  if (message.mentions.everyone) return;
  if (isExcludedChannel(message)) return;

  const content = message.content?.trim() ?? '';
  if (!content) return;

  const clientUserId = client?.user?.id;
  if (!clientUserId) return;

  const isBotMentioned = message.mentions.users.has(clientUserId);
  const isBradMentioned = DISCORD_BRAD_USER_ID
    ? message.mentions.users.has(DISCORD_BRAD_USER_ID)
    : false;

  const isBradAuthor = DISCORD_BRAD_USER_ID
    ? message.author.id === DISCORD_BRAD_USER_ID
    : false;
  const repliedTo = await getRepliedToUsers(message, [DISCORD_BRAD_USER_ID, clientUserId]);
  const isReplyToBrad = DISCORD_BRAD_USER_ID ? repliedTo.has(DISCORD_BRAD_USER_ID) : false;
  const isReplyToBot = repliedTo.has(clientUserId);

  if (isBradMentioned && !isBotMentioned) return;
  if (isReplyToBrad && !isBotMentioned) return;
  if (isBradAuthor && !isBotMentioned) return;

  const channel = message.channel;
  const parentIdIfThread = 'parentId' in channel ? channel.parentId : null;
  const isDedicatedChannel =
    DISCORD_DEDICATED_AI_CHANNEL_ID != null &&
    (message.channelId === DISCORD_DEDICATED_AI_CHANNEL_ID ||
      parentIdIfThread === DISCORD_DEDICATED_AI_CHANNEL_ID);
  if (!isDedicatedChannel && !isBotMentioned && !isReplyToBot) return;

  const authorId = message.author.id;
  if (!checkUserCooldown(authorId)) return;

  if (!checkUserRateLimit(authorId)) {
    await safeReply(message, 'You are sending messages a bit quickly. Try again in a few minutes.');
    return;
  }

  if (activeLlmCalls >= CONCURRENCY_LIMIT) {
    if (waitingLlmCalls >= QUEUE_MAX_DEPTH) {
      await safeReply(message, 'Busy helping other people right now. Try again in a moment.');
      return;
    }
    waitingLlmCalls++;
    try {
      while (activeLlmCalls >= CONCURRENCY_LIMIT) {
        await sleep(200);
      }
    } finally {
      waitingLlmCalls--;
    }
  }

  activeLlmCalls++;
  let typingInterval: NodeJS.Timeout | null = null;
  let stage: 'prepare' | 'history' | 'ask' | 'send' | 'store' = 'prepare';
  let release = (): void => undefined;

  try {
    const strippedContent = stripBotMention(content, clientUserId);
    if (!strippedContent) return;

    // Discord's typing indicator expires after 10s.
    try {
      if (message.channel.isTextBased() && 'sendTyping' in message.channel) {
        await message.channel.sendTyping();
        typingInterval = setInterval(() => {
          if (message.channel.isTextBased() && 'sendTyping' in message.channel) {
            message.channel.sendTyping().catch(() => {});
          }
        }, 8_000);
      }
    } catch {}

    const truncatedInput = cutText(strippedContent, DISCORD_MAX_MESSAGE_CHARS);

    stage = 'history';
    let dbResult = await loadConversationForReply(message, authorId);
    if (!dbResult.conversationId && !message.channel.isThread()) {
      dbResult = await loadRecentConversation(authorId);
    }
    const conversationId = dbResult.conversationId;

    // Discord thread history lacks the fallback flag and timestamp needed for deduplication.
    const turn = await claimChatTurn(conversationId ?? authorId, truncatedInput, conversationId ? dbResult.history : [], PLATFORM_DISCORD);
    if (turn.kind !== 'run') {
      if (typingInterval) {
        clearInterval(typingInterval);
        typingInterval = null;
      }
      if (turn.kind === 'busy') return;
      stage = 'send';
      const resent = await sendAnswer(message, splitForDiscord(turn.content, DISCORD_SPLIT_CHARS));
      if (resent.kind === 'none-sent') await safeReply(message, ERROR_REPLY);
      return;
    }
    release = turn.release;

    const thread = !conversationId && message.channel.isThread() ? await loadThreadHistory(message, clientUserId) : null;
    const history: Array<{ role: 'user' | 'assistant'; content: string }> = conversationId
      ? dbResult.history.map(h => ({ role: h.role, content: h.content }))
      : (thread?.history ?? []);

    stage = 'ask';
    const tBeforeLlm = Date.now();
    const result = await platformChatCompletion({
      message: truncatedInput,
      history,
      routerHistory: thread?.routerHistory,
      purpose: 'DISCORD',
    });
    const tAfterLlm = Date.now();
    stage = 'send';

    reportChatFallback({
      completion: result,
      platform: 'discord',
      latencyMs: tAfterLlm - tBeforeLlm,
      conversationId: conversationId ?? null,
    });

    if (typingInterval) {
      clearInterval(typingInterval);
      typingInterval = null;
    }

    // Leave room under Discord's 2000-character cap for the first chunk's user mention.
    const chunks = result.silent ? [] : splitForDiscord(result.content, DISCORD_SPLIT_CHARS);
    const sent = await sendAnswer(message, chunks);
    if (sent.kind === 'none-sent') {
      await safeReply(message, ERROR_REPLY);
      return;
    }

    // Store only the text sent. Mark partial replies so dedup never re-serves them.
    stage = 'store';
    persistConversation({
      conversationId,
      authorId,
      userMessage: truncatedInput,
      userDiscordMessageId: message.id,
      assistantContent: sent.kind === 'partial' ? sentText(result.content, sent.sent) : result.content,
      silent: result.silent === true,
      assistantDiscordMessageIds: sent.sent.map(c => c.id),
      usage: result.usage,
      isFallback: result.isFallback,
      failureMode: sent.kind === 'partial' ? 'partial' : result.failureMode,
      errorDetail: result.errorDetail,
      routerResult: result.routerResult,
      replaced: result.replaced,
      reduced: result.reduced,
      classifier: {
        classification: result.classifier.classification,
        routerSkipped: result.classifier.routerSkipped,
      },
      contextFirst: result.turn.first,
      contextRecent: result.turn.recent,
    }).catch((err) => {
      console.error('Discord: persistConversation failed:', safeErrorFields(err));
      Sentry.captureException(err, {
        tags: { platform: PLATFORM_DISCORD, subsystem: 'persist' },
      });
    });
  } catch (err) {
    if (typingInterval) clearInterval(typingInterval);
    console.error('Discord handleMessage error:', errorKind(err));
    // Never send the error. It can carry the question or request body.
    // Use a fresh stack because ContextLines can read any file a frame names.
    Sentry.captureException(new DiscordHandleError(), { level: 'error', fingerprint: ['discord-handle', errorTag(err), stage],
      tags: { platform: PLATFORM_DISCORD, subsystem: 'handle', code: errorTag(err), stage } });
    await safeReply(message, ERROR_REPLY);
  } finally {
    activeLlmCalls--;
    release();
  }
}

startDiscordBot();
