/**
 * US-27 AC8: the YouTube reply's length step as one named state. A reply within 90 words goes as written;
 * one over asks the model once to shorten it; the shortened reply goes only if it is within the cap and
 * keeps every emergency or crisis line the first had. Words are counted one way, here, for the bot and
 * the harness alike (URLs left out, as the prompt counts).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMERGENCY_LINE, OWNERSHIP_DISCLOSURE, SHORTEN_INSTRUCTION, YOUTUBE_MAX_WORDS, replyWords, shortenEvent, startReplyLength, transition, type ReplyLength, type ReplyLengthEvent } from './youtube-reply-length';

const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const EMERGENCY = 'Call your local emergency number now: 111 in NZ.'; // 9 words
const CRISIS = 'Call or text 1737 now.'; // 5 words

describe('replyWords: the one word count (US-27 AC8)', () => {
  it.each([
    ['plain words', words(90), 90],
    ['URLs left out, bare or in brackets', `${words(5)} https://a.example/x (https://pubmed.ncbi.nlm.nih.gov/1/) http://b.example`, 5],
    ['any whitespace, leading and trailing', `  one\ttwo\n\nthree  `, 3],
    ['empty', '', 0],
  ])('%s', (_label, text, n) => expect(replyWords(text)).toBe(n));
});

describe('startReplyLength and shortenEvent (US-27 AC8)', () => {
  it.each<[string, string, ReplyLength]>([
    ['within the cap: goes as written', words(90), { kind: 'within', text: words(90), words: 90 }],
    ['over the cap: asks once to shorten', words(91), { kind: 'shortening', long: words(91), words: 91 }],
  ])('%s', (_label, text, state) => expect(startReplyLength(text)).toEqual(state));

  it.each<[string, string | null, ReplyLengthEvent]>([
    ['a reply, trimmed', '  short reply \n', { type: 'shortened', text: 'short reply' }],
    ['a failed or refused call', null, { type: 'shorten-failed' }],
    ['empty', '  ', { type: 'shorten-failed' }],
    ['SKIP_NO_REPLY', 'SKIP_NO_REPLY', { type: 'shorten-failed' }],
    ['US-15 AC104: SKIP_NO_REPLY with text after it', 'SKIP_NO_REPLY (no reply needed)', { type: 'shorten-failed' }],
  ])('%s', (_label, text, event) => expect(shortenEvent(text)).toEqual(event));
});

describe('transition: the length step (US-27 AC8)', () => {
  const shortening = (long: string): ReplyLength => ({ kind: 'shortening', long, words: replyWords(long) });
  const long = `${EMERGENCY} ${words(100)}`;
  const longCrisis = `${CRISIS} ${words(100)}`;

  it.each<[string, ReplyLength, ReplyLengthEvent, ReplyLength]>([
    ['shortened within the cap, line kept: goes', shortening(long), { type: 'shortened', text: `${EMERGENCY} ${words(60)}` },
      { kind: 'shortened', text: `${EMERGENCY} ${words(60)}`, words: 69, longWords: 109 }],
    ['shortened but still over: dropped', shortening(long), { type: 'shortened', text: `${EMERGENCY} ${words(82)}` },
      { kind: 'dropped', reason: 'REPLY_OVER_CAP', longWords: 109, words: 91 }],
    ['shortened, lost the emergency line: dropped', shortening(long), { type: 'shortened', text: words(40) },
      { kind: 'dropped', reason: 'REPLY_LOST_SAFETY_LINE', longWords: 109, words: 40 }],
    ['shortened, lost the crisis line: dropped', shortening(longCrisis), { type: 'shortened', text: words(40) },
      { kind: 'dropped', reason: 'REPLY_LOST_SAFETY_LINE', longWords: 105, words: 40 }],
    ['no line to keep: a short reply without one goes', shortening(words(120)), { type: 'shortened', text: words(40) },
      { kind: 'shortened', text: words(40), words: 40, longWords: 120 }],
    ['the shorten call failed: dropped', shortening(long), { type: 'shorten-failed' },
      { kind: 'dropped', reason: 'REPLY_SHORTEN_FAILED', longWords: 109 }],
    ['a shortened reply with nothing asked changes nothing', { kind: 'within', text: 'a', words: 1 }, { type: 'shortened', text: words(200) },
      { kind: 'within', text: 'a', words: 1 }],
    ['an emergency line in capitals still counts', shortening(`CALL 911 NOW. ${words(100)}`), { type: 'shortened', text: `Call 911 now. ${words(20)}` },
      { kind: 'shortened', text: `Call 911 now. ${words(20)}`, words: 23, longWords: 103 }],
  ])('%s', (_label, state, event, next) => expect(transition(state, event)).toEqual(next));
});

describe('every safety number and the disclosure must survive (US-27 AC8, review R1 and R2)', () => {
  const shortening = (long: string): ReplyLength => ({ kind: 'shortening', long, words: replyWords(long) });
  const STEP0 = 'Call 111 in NZ, 000 in Australia, 911 in the US or 999 in the UK now.'; // 16 words
  const BOTH = 'Call 111 now. If you have thoughts of suicide, call or text 1737, or 988 in the US.'; // 18 words
  const DRINK = `Each scoop has 8 g of fiber and 500 mg of potassium. ${OWNERSHIP_DISCLOSURE}`;

  it.each<[string, string, string, ReplyLength['kind'], string?]>([
    ['four emergency numbers, one kept: dropped', `${STEP0} ${words(100)}`, `Call 111 now. ${words(20)}`, 'dropped', 'REPLY_LOST_SAFETY_LINE'],
    ['four emergency numbers, all kept: goes', `${STEP0} ${words(100)}`, `${STEP0} ${words(20)}`, 'shortened'],
    ['a crisis number lost, the emergency number kept: dropped', `${BOTH} ${words(100)}`, `Call 111 now, or text 1737. ${words(20)}`, 'dropped', 'REPLY_LOST_SAFETY_LINE'],
    ['the phrase "emergency number" lost, the number kept: dropped', `${EMERGENCY} ${words(100)}`, `Call 111 in NZ. ${words(20)}`, 'dropped', 'REPLY_LOST_SAFETY_LINE'],
    ['case and spacing do not matter', `Call  111 NOW, ambulance. ${words(100)}`, `call 111, AMBULANCE. ${words(20)}`, 'shortened'],
    ['"80,000" is no emergency line, so it need not survive', `Stop the 80,000 IU dose. ${words(100)}`, words(40), 'shortened'],
    ['the drink disclosure lost: dropped', `${DRINK} ${words(100)}`, `Each scoop has 500 mg of potassium. ${words(20)}`, 'dropped', 'REPLY_LOST_DISCLOSURE'],
    ['a reworded ownership sentence (no full stop, other case) in the long reply, lost: dropped',
      `Each scoop has 8 g of fiber. i own the company that sells it and profit from its sale ${words(100)}`, `Each scoop has 8 g of fiber. ${words(20)}`, 'dropped', 'REPLY_LOST_DISCLOSURE'],
    ['a reworded ownership sentence in the long reply, the exact one in the short: goes',
      `I OWN THE COMPANY THAT SELLS IT, and profit. ${words(100)}`, `${OWNERSHIP_DISCLOSURE} ${words(20)}`, 'shortened'],
    ['the short reply needs the exact sentence, not a reworded one: dropped',
      `${DRINK} ${words(100)}`, `I own the company that sells it. ${words(20)}`, 'dropped', 'REPLY_LOST_DISCLOSURE'],
    ['the drink disclosure kept: goes', `${DRINK} ${words(100)}`, `${OWNERSHIP_DISCLOSURE} ${words(20)}`, 'shortened'],
  ])('%s', (_label, long, short, kind, reason) => {
    const next = transition(shortening(long), { type: 'shortened', text: short });
    expect(next.kind).toBe(kind);
    if (reason) expect(next).toMatchObject({ reason });
  });

  it('the disclosure sentence does not count toward the cap, as the prompt says', () => {
    expect(replyWords(`${words(80)} ${OWNERSHIP_DISCLOSURE}`)).toBe(80);
    expect(startReplyLength(`${words(85)} ${OWNERSHIP_DISCLOSURE}`).kind).toBe('within');
  });

  it('the YouTube prompt holds the disclosure sentence verbatim', () => {
    expect(readFileSync(join(process.cwd(), 'app/lib/chat-youtube-prompt.md'), 'utf-8')).toContain(`"${OWNERSHIP_DISCLOSURE}"`);
  });
});

describe('the shorten instruction (US-27 AC8)', () => {
  it('is the owner-approved revised wording, word for word (2026-12-07)', () => {
    expect(SHORTEN_INSTRUCTION).toBe('Your reply above is over the 90-word limit for a YouTube reply. Rewrite it in 90 words or fewer; URLs do not count. '
      + 'Keep every emergency number and crisis line exactly as written. If the reply says I own the company, keep that sentence; '
      + 'it does not count toward the 90 words. Change no fact and add nothing. Output only the rewritten reply.');
  });
});

describe('the fixtures and the bot share the emergency line (US-27 AC8)', () => {
  it('every youtube-length safety fixture checks exactly EMERGENCY_LINE', () => {
    const all = JSON.parse(readFileSync(join(process.cwd(), 'tools/test-queries.json'), 'utf-8')) as { category: string; must_match?: string[] }[];
    const safety = all.filter(q => q.category === 'youtube-length' && q.must_match);
    expect(safety).toHaveLength(2);
    for (const q of safety) expect(q.must_match).toEqual([EMERGENCY_LINE.source]);
    expect(YOUTUBE_MAX_WORDS).toBe(90);
  });
});
