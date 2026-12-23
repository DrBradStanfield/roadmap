export const POLL_INTERVAL_MS = 30 * 60_000;
export const COMMENTS_PER_TICK = 100;        // YouTube returns up to 100 per page
export const DAILY_REPLY_CAP = 50;
export const PER_VIDEO_REPLY_CAP = 30; // per video lifetime
export const COMMENT_MAX_AGE_DAYS = 7;
export const MIN_WORDS = 5;
export const CRISIS = /\b(die|suicid\w*|kill (myself|me)|chest pain|can'?t breathe|cannot breathe|overdos\w*)\b/i;

export const FOLLOWUP_MIN_WORDS = 3;
export const MAX_CHANNEL_REPLIES_PER_THREAD = 2; // initial reply plus at most one follow-up (screenshot risk)
export const MAX_FOLLOWUP_EVALUATIONS_PER_THREAD = 3; // follow-up model runs, any outcome
export const FOLLOWUP_THREADS_PER_TICK = 25;
// Count from the claim. The comment may have been edited since.
export const KEPT_ANSWER_MAX_AGE_MS = 24 * 60 * 60_000;
export const YOUTUBE_TIMEOUT_MS = 15_000; // Per Google call. A stalled socket must not hold the tick.

export const PLATFORM_YOUTUBE = 'youtube';

// `chat_*.user_id` requires a profile and may share Discord's pseudonymous ID.
// Use `chat_conversations.platform` to tell the rows apart.
export const BOT_PROFILE_ID = process.env.YOUTUBE_BOT_PROFILE_ID ?? process.env.DISCORD_BOT_PROFILE_ID;

export const CHANNEL_ID = process.env.YOUTUBE_BOT_CHANNEL_ID;
export const CLIENT_ID = process.env.YOUTUBE_BOT_CLIENT_ID;
export const CLIENT_SECRET = process.env.YOUTUBE_BOT_CLIENT_SECRET;
export const REFRESH_TOKEN = process.env.YOUTUBE_BOT_REFRESH_TOKEN;
