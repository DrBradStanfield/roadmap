import { describe, it, expect } from 'vitest';
import { scrubQuestion } from './chat-question-scrub.server';
import type { AnthropicResult } from './anthropic.server';

// US-15 AC44f: a [contact] placeholder is checked word by word (split on
// spaces), so it cannot swallow a lower-case word set apart by spaces, other
// than a street word or a word holding a digit, #, @, :// or www., beside a
// phone, an email, a web address or a house number. Synthetic questions only.

const USAGE = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };

// A finished structured answer (US-15 AC106): its text is the JSON the schema asked for.
const answer = (scrubbed: string): AnthropicResult => {
  const text = JSON.stringify({ scrubbed });
  return { content: text, usage: USAGE, stopReason: 'end_turn', contentBlocks: [{ type: 'text', text }] };
};

const scrub = (question: string, scrubbed: string) => scrubQuestion(question, { call: async () => answer(scrubbed) });

describe('scrubQuestion: US-15 AC44f a contact placeholder checks each space-separated word it covers', () => {
  it.each([
    ['a diagnosis in a numbered span holding "way"', 'I think 98 days of cancer on the way home is it serious?', 'I think [contact] is it serious?'],
    ['a symptom in a numbered span holding "place"', 'I had 3 weeks of nausea in this place, what helps?', 'I had [contact], what helps?'],
    ['a symptom in a numbered span holding "close"', 'I get 2 headaches a day close to bedtime, what helps?', 'I get [contact], what helps?'],
    ['a symptom in a numbered span holding "drive"', 'I had 4 days of pain on a long drive, what helps?', 'I had [contact], what helps?'],
    ['a diagnosis in a numbered span holding "court"', 'I got 2 gout flares at court, what helps?', 'I got [contact], what helps?'],
    ['a diagnosis before an "@"', 'I think cancer @50 daily is it serious?', 'I think [contact] is it serious?'],
    ['a diagnosis before a phone', 'I have gout call 021 123 4567 today', 'I have [contact] today'],
    ['a lab name with a capital inside it before a phone', 'my eGFR 021 123 4567 is low, is it serious?', 'my [contact] is low, is it serious?'],
    ['a diagnosis before a web address', 'I read asthma www.example.com today, is it right?', 'I read [contact] today, is it right?'],
    ['a drug before an email', 'is statins jo@example.com ok?', 'is [contact] ok?'],
    ['a symptom after an email', 'send it to jo@example.com fatigue and my BP is 140/90', 'send it to [contact] and my BP is 140/90'],
    ['a street word glued into a lower-case word', 'I think 98 pain-all-the-way is it serious?', 'I think [contact] is it serious?'],
    ['an address typed in lower case', 'I live at 12 main st and my BP is 140/90', 'I live at [contact] and my BP is 140/90'],
  ])('skips %s', async (_, q, a) => {
    expect(await scrub(q, a)).toBeNull();
  });

  it('control: skips a street with no house number, which is a place, not a contact', async () => {
    expect(await scrub('I live on Rose Lane and my BP is 140/90', 'I live on [contact] and my BP is 140/90')).toBeNull();
  });

  it.each([
    ['control: a street address with a suburb', 'I live at 14 Rose Lane, Ponsonby and my BP is 140/90', 'I live at [contact] and my BP is 140/90'],
    ['control: a lower-case street word with a comma, then a suburb', 'I live at 7 Kauri way, Ponsonby and my TSH is 4.1', 'I live at [contact] and my TSH is 4.1'],
    ['control: a lower-case street word with its full stop', 'my GP is at 12 Rose st. and my BP is 140/90', 'my GP is at [contact] and my BP is 140/90'],
    ['control: a house number with a letter', 'I live at 12a Rose Lane and my BP is 140/90', 'I live at [contact] and my BP is 140/90'],
    ['control: a masked widget house number with a letter', 'I live at ##b Rose Lane and my BP is ###/##', 'I live at [contact] and my BP is ###/##'],
    ['control: a phone', 'call me on 021 123 4567 about my ferritin', 'call me on [contact] about my ferritin'],
    ['control: an email', 'email jo.bloggs@example.co.nz about my LDL', 'email [contact] about my LDL'],
    ['control: a handle', 'find me at @alice_s about my ferritin', 'find me at [contact] about my ferritin'],
    ['control: a web address with no scheme', 'see www.example.com for my labs', 'see [contact] for my labs'],
    ['control: a web address with a scheme', 'see https://example.com/labs for my labs', 'see [contact] for my labs'],
  ])('keeps %s', async (_, q, a) => {
    expect(await scrub(q, a)).toBe(a);
  });
});
