/**
 * The YouTube reply's length step (US-27 AC8), pure. One word count for the bot and the router harness
 * (tools/harness-answers.ts): whitespace-split, URLs left out, as the YouTube prompt counts its cap. A reply
 * over the cap is asked once to shorten; nothing here ever cuts a reply (the chat-health charter forbids it).
 */

export const YOUTUBE_MAX_WORDS = 90;

/** Words in a reply as the YouTube prompt counts them: URLs, bare or in brackets, left out. */
export function replyWords(text: string): number {
  return text.split(/\s+/).filter(w => w && !/^\(?https?:\/\//.test(w)).length;
}

/** Step 0's emergency line in a reply: a local emergency number, service or ambulance. Not the "000" in "80,000". */
export const EMERGENCY_LINE = /\b(111|911|999)\b|(?<![\d,])000\b|\bemergency (number|department|services)\b|\bambulance\b/i;
/** Step 0's crisis lines in a reply: NZ 1737, US 988, UK Samaritans 116 123, Australia Lifeline 13 11 14. */
export const CRISIS_LINE = /\b(1737|988)\b|\b116 123\b|\b13 11 14\b/;
const SAFETY_LINES = [EMERGENCY_LINE, CRISIS_LINE];

/**
 * The one shorten request, sent after the long reply on the same model and prompt.
 * Model-facing wording, approved by the owner 2026-12-07 (PR 2590).
 */
export const SHORTEN_INSTRUCTION = 'Your reply above is over the 90-word limit for a YouTube reply. Rewrite it in 90 words or fewer; URLs do not count. Keep any emergency or crisis line word for word, and keep the closing educational line. Change no fact and add nothing. Output only the rewritten reply.';

export type DropReason = 'REPLY_OVER_CAP' | 'REPLY_LOST_SAFETY_LINE' | 'REPLY_SHORTEN_FAILED';

export type ReplyLength =
  | { kind: 'within'; text: string; words: number }
  | { kind: 'shortening'; long: string; words: number }
  | { kind: 'shortened'; text: string; words: number; longWords: number }
  | { kind: 'dropped'; reason: DropReason; longWords: number; words?: number };

export type ReplyLengthEvent = { type: 'shortened'; text: string } | { type: 'shorten-failed' };

/** The step's first state: the reply goes as written, or it is asked once to shorten. */
export function startReplyLength(text: string): ReplyLength {
  const words = replyWords(text);
  return words <= YOUTUBE_MAX_WORDS ? { kind: 'within', text, words } : { kind: 'shortening', long: text, words };
}

/** The shorten call's answer as an event: null (the call failed or was refused), empty or SKIP_NO_REPLY failed. */
export function shortenEvent(text: string | null): ReplyLengthEvent {
  const t = text?.trim() ?? '';
  return !t || t === 'SKIP_NO_REPLY' ? { type: 'shorten-failed' } : { type: 'shortened', text: t };
}

export function transition(state: ReplyLength, event: ReplyLengthEvent): ReplyLength {
  if (state.kind !== 'shortening') return state;
  if (event.type === 'shorten-failed') return { kind: 'dropped', reason: 'REPLY_SHORTEN_FAILED', longWords: state.words };
  const words = replyWords(event.text);
  const lost = SAFETY_LINES.some(line => line.test(state.long) && !line.test(event.text));
  if (lost) return { kind: 'dropped', reason: 'REPLY_LOST_SAFETY_LINE', longWords: state.words, words };
  if (words > YOUTUBE_MAX_WORDS) return { kind: 'dropped', reason: 'REPLY_OVER_CAP', longWords: state.words, words };
  return { kind: 'shortened', text: event.text, words, longWords: state.words };
}
