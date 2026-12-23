// Ask once to shorten on the same model and prompt. Never truncate a reply.

export const YOUTUBE_MAX_WORDS = 90;

// The YouTube prompt requires the drink disclosure word for word. It is exempt from the cap.
export const OWNERSHIP_DISCLOSURE = 'I own the company that sells it and profit from its sale.';

// The bot and router harness must count words as the prompt does, excluding URLs.
export function replyWords(text: string): number {
  return text.split(OWNERSHIP_DISCLOSURE).join(' ').split(/\s+/).filter(w => w && !/^\(?https?:\/\//.test(w)).length;
}

// The 000 in 80,000 is not an emergency number.
export const EMERGENCY_LINE = /\b(111|911|999)\b|(?<![\d,])000\b|\bemergency (number|department|services)\b|\bambulance\b/i;
// NZ 1737, US 988, UK Samaritans 116 123, Australia Lifeline 13 11 14.
export const CRISIS_LINE = /\b(1737|988)\b|\b116 123\b|\b13 11 14\b/;
function safetyMatches(text: string): Set<string> {
  const found = [EMERGENCY_LINE, CRISIS_LINE].flatMap(line => [...text.matchAll(new RegExp(line.source, 'gi'))].map(m => m[0]));
  return new Set(found.map(m => m.toLowerCase().replace(/\s+/g, ' ')));
}

export const SHORTEN_INSTRUCTION = 'Your reply above is over the 90-word limit for a YouTube reply. Rewrite it in 90 words or fewer; URLs do not count. Keep every emergency number and crisis line exactly as written. If the reply says I own the company, keep that sentence; it does not count toward the 90 words. Change no fact and add nothing. Output only the rewritten reply.';

export type ReplyLength =
  | { kind: 'within'; text: string; words: number }
  | { kind: 'shortening'; long: string; words: number }
  | { kind: 'shortened'; text: string; words: number; longWords: number }
  | { kind: 'dropped'; reason: 'REPLY_OVER_CAP' | 'REPLY_LOST_SAFETY_LINE' | 'REPLY_LOST_DISCLOSURE'; longWords: number; words: number }
  | { kind: 'dropped'; reason: 'REPLY_SHORTEN_FAILED'; longWords: number };

export type ReplyLengthEvent = { type: 'shortened'; text: string } | { type: 'shorten-failed' };

export function startReplyLength(text: string): ReplyLength {
  const words = replyWords(text);
  return words <= YOUTUBE_MAX_WORDS ? { kind: 'within', text, words } : { kind: 'shortening', long: text, words };
}

// Null means the call failed or was refused.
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
  // Even a partial disclosure matching this phrase requires the exact sentence in the rewrite.
  if (/i own the company that sells it/i.test(state.long) && !event.text.includes(OWNERSHIP_DISCLOSURE)) {
    return { kind: 'dropped', reason: 'REPLY_LOST_DISCLOSURE', longWords: state.words, words };
  }
  if (words > YOUTUBE_MAX_WORDS) return { kind: 'dropped', reason: 'REPLY_OVER_CAP', longWords: state.words, words };
  return { kind: 'shortened', text: event.text, words, longWords: state.words };
}
