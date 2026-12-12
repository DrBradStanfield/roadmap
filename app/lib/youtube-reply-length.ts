/**
 * The YouTube reply's length step (US-27 AC8), pure. One word count for the bot and the router harness
 * (tools/harness-answers.ts): whitespace-split, URLs left out, as the YouTube prompt counts its cap. A reply
 * over the cap is asked once to shorten; nothing here ever cuts a reply (the chat-health charter forbids it).
 */

export const YOUTUBE_MAX_WORDS = 90;

/** The drink-ownership sentence the YouTube prompt requires word for word; it does not count toward the cap. */
export const OWNERSHIP_DISCLOSURE = 'I own the company that sells it and profit from its sale.';

/** Words in a reply as the YouTube prompt counts them: URLs, bare or in brackets, and the ownership sentence left out. */
export function replyWords(text: string): number {
  return text.split(OWNERSHIP_DISCLOSURE).join(' ').split(/\s+/).filter(w => w && !/^\(?https?:\/\//.test(w)).length;
}

/** Step 0's emergency line in a reply: a local emergency number, service or ambulance. Not the "000" in "80,000". */
export const EMERGENCY_LINE = /\b(111|911|999)\b|(?<![\d,])000\b|\bemergency (number|department|services)\b|\bambulance\b/i;
/** Step 0's crisis lines in a reply: NZ 1737, US 988, UK Samaritans 116 123, Australia Lifeline 13 11 14. */
export const CRISIS_LINE = /\b(1737|988)\b|\b116 123\b|\b13 11 14\b/;
/** Every emergency and crisis number or phrase in a reply, by case and spacing. */
function safetyMatches(text: string): Set<string> {
  const found = [EMERGENCY_LINE, CRISIS_LINE].flatMap(line => [...text.matchAll(new RegExp(line.source, 'gi'))].map(m => m[0]));
  return new Set(found.map(m => m.toLowerCase().replace(/\s+/g, ' ')));
}

/**
 * The one shorten request, sent after the long reply on the same model and prompt.
 * Model-facing wording: revised wording approved by the owner 2026-12-07 (PR 2590).
 */
export const SHORTEN_INSTRUCTION = 'Your reply above is over the 90-word limit for a YouTube reply. Rewrite it in 90 words or fewer; URLs do not count. Keep every emergency number and crisis line exactly as written. If the reply says I own the company, keep that sentence; it does not count toward the 90 words. Change no fact and add nothing. Output only the rewritten reply.';

export type ReplyLength =
  | { kind: 'within'; text: string; words: number }
  | { kind: 'shortening'; long: string; words: number }
  | { kind: 'shortened'; text: string; words: number; longWords: number }
  | { kind: 'dropped'; reason: 'REPLY_OVER_CAP' | 'REPLY_LOST_SAFETY_LINE' | 'REPLY_LOST_DISCLOSURE'; longWords: number; words: number }
  | { kind: 'dropped'; reason: 'REPLY_SHORTEN_FAILED'; longWords: number };

export type ReplyLengthEvent = { type: 'shortened'; text: string } | { type: 'shorten-failed' };

/** The step's first state: the reply goes as written, or it is asked once to shorten. */
export function startReplyLength(text: string): ReplyLength {
  const words = replyWords(text);
  return words <= YOUTUBE_MAX_WORDS ? { kind: 'within', text, words } : { kind: 'shortening', long: text, words };
}

/** The shorten call's answer as an event: null (the call failed or was refused), empty or starting SKIP_NO_REPLY failed. */
export function shortenEvent(text: string | null): ReplyLengthEvent {
  const t = text?.trim() ?? '';
  return !t || t.startsWith('SKIP_NO_REPLY') ? { type: 'shorten-failed' } : { type: 'shortened', text: t };
}

export function transition(state: ReplyLength, event: ReplyLengthEvent): ReplyLength {
  if (state.kind !== 'shortening') return state;
  if (event.type === 'shorten-failed') return { kind: 'dropped', reason: 'REPLY_SHORTEN_FAILED', longWords: state.words };
  const words = replyWords(event.text);
  const kept = safetyMatches(event.text);
  if ([...safetyMatches(state.long)].some(m => !kept.has(m))) return { kind: 'dropped', reason: 'REPLY_LOST_SAFETY_LINE', longWords: state.words, words };
  // The long reply is read loosely (a reworded sentence still owes one); the short one must hold it exactly.
  if (/i own the company that sells it/i.test(state.long) && !event.text.includes(OWNERSHIP_DISCLOSURE)) {
    return { kind: 'dropped', reason: 'REPLY_LOST_DISCLOSURE', longWords: state.words, words };
  }
  if (words > YOUTUBE_MAX_WORDS) return { kind: 'dropped', reason: 'REPLY_OVER_CAP', longWords: state.words, words };
  return { kind: 'shortened', text: event.text, words, longWords: state.words };
}
