export const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN;
// "Server ID" in Discord UI = "Guild ID" in Discord API. Same thing.
export const DISCORD_GUILD_ID = process.env.DISCORD_SERVER_ID;
export const DISCORD_BRAD_USER_ID = process.env.DISCORD_DrBradStanfield_USER_ID;
export const DISCORD_BOT_PROFILE_ID = process.env.DISCORD_BOT_PROFILE_ID;
// The bot auto-responds without an @mention in this channel and its threads.
export const DISCORD_DEDICATED_AI_CHANNEL_ID = process.env.DISCORD_DEDICATED_AI_CHANNEL_ID;
// Comma-separated channel IDs where the bot never responds, even if @mentioned.
export const DISCORD_EXCLUDED_CHANNEL_IDS = new Set(
  (process.env.DISCORD_EXCLUDED_CHANNEL_IDS ?? '').split(',').map(s => s.trim()).filter(Boolean)
);

export const DISCORD_MAX_MESSAGE_CHARS = 2000;     // Discord's own per-message cap
// Leave 50 chars for the first chunk's mention so it cannot exceed Discord's cap.
export const DISCORD_SPLIT_CHARS = 1950;
export const USER_RATE_LIMIT_MAX = 10;
export const USER_RATE_LIMIT_WINDOW_MS = 60 * 60_000;
export const USER_RATE_LIMIT_CLEANUP_MS = 15 * 60_000;
export const USER_COOLDOWN_MS = 3_000;
export const CONCURRENCY_LIMIT = 3;                 // max concurrent LLM calls
export const QUEUE_MAX_DEPTH = 10;
export const HISTORY_MSG_LIMIT = 20;                // cap per-conversation history sent to LLM
// A new non-reply message within this window continues the user's last conversation.
export const RECENT_CONVERSATION_WINDOW_MS = 30 * 60_000;
export const SIGN_IN_RETRY_WAITS_MS: readonly number[] = [10_000, 60_000, 5 * 60_000, 15 * 60_000];
export const PLATFORM_DISCORD = 'discord';
