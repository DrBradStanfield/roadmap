import { describe, it, expect } from 'vitest';
import { scrubQuestion } from './chat-question-scrub.server';
import type { AnthropicResult } from './anthropic.server';

// US-15 AC44g: a [name], [place] or [job] placeholder stands only for words
// that each start with a capital letter or are AC44c joining words, and a word
// glued to another by punctuation other than an apostrophe, with no space
// ("Jane,metformin"), counts as two words, so the placeholder cannot swallow a
// lower-case word glued on that way (AC44c's joining words aside). Synthetic
// questions only.

const USAGE = { inputTokens: 0, outputTokens: 0, cacheCreationTokens: 0, cacheReadTokens: 0 };

// A finished structured answer (US-15 AC106): its text is the JSON the schema asked for.
const answer = (scrubbed: string): AnthropicResult => {
  const text = JSON.stringify({ scrubbed });
  return { content: text, usage: USAGE, stopReason: 'end_turn', contentBlocks: [{ type: 'text', text }] };
};

const scrub = (question: string, scrubbed: string) => scrubQuestion(question, { call: async () => answer(scrubbed) });

describe('scrubQuestion: US-15 AC44g a name, place or job placeholder covers no lower-case word glued on by punctuation other than an apostrophe, AC44c\'s joining words aside', () => {
  it.each([
    ['a drug glued by a comma', 'I think Jane,metformin today, what diet helps?', 'I think [name] today, what diet helps?'],
    ['a diagnosis glued by a slash', 'I think Alice/cancer is it serious?', 'I think [name] is it serious?'],
    ['a drug glued by a plus', 'my GP said Bob+statins what helps?', 'my GP said [name] what helps?'],
    ['a symptom glued by an ampersand', 'Jane&fatigue what helps?', '[name] what helps?'],
    ['a diagnosis glued by a colon', 'I think Alice:gout what helps?', 'I think [name] what helps?'],
    ['a diagnosis glued by an opening bracket', 'I think Bob(asthma is it serious?', 'I think [name] is it serious?'],
    ['a symptom glued by an ellipsis', 'I think Jane…insomnia what helps?', 'I think [name] what helps?'],
    ['a drug glued by a hyphen', 'I think Jane-ozempic is it serious?', 'I think [name] is it serious?'],
    ['a drug glued by a full stop', 'I think Jane.metformin is it serious?', 'I think [name] is it serious?'],
    ['a drug glued after two names glued by slashes', 'ask Jane/Bob/metformin about my BP', 'ask [name] about my BP'],
    ['a drug glued to the last word of a full name', 'my GP Jane Smith,metformin what helps?', 'my GP [name] what helps?'],
    ['a drug glued to the first word of a full name', 'my GP Jane,metformin Smith what helps?', 'my GP [name] what helps?'],
    ['a symptom glued to a place', 'I live in Auckland,headaches is it the pollen?', 'I live in [place] is it the pollen?'],
    ['a drug glued to an employer', 'I work at Fonterra/metformin is it safe?', 'I work at [job] is it safe?'],
    ['one lower-case letter glued by a tilde to a titled name', 'I think Dr Ngaio~l today, what diet helps?', 'I think [name] today, what diet helps?'],
    ['a place with a lower-case part between hyphens (a false skip, accepted)', 'I live in Stratford-upon-Avon, is shift work bad?', 'I live in [place], is shift work bad?'],
    ['control: a lone ampersand between names', 'I work at Johnson & Johnson, is shift work bad?', 'I work at [job], is shift work bad?'],
  ])('skips %s', async (_, q, a) => {
    expect(await scrub(q, a)).toBeNull();
  });

  // Glue characters beyond the rows above, one test each: a list of the
  // characters above instead of the class would keep these copies.
  it.each([';', '_', '\u2014', '|', '*', '=', '?', '"', '\u200B'])('skips a drug glued by %j', async (c) => {
    expect(await scrub(`I think Jane${c}metformin today, what diet helps?`, 'I think [name] today, what diet helps?')).toBeNull();
  });

  it.each([
    ['control: two names glued by a slash', 'ask Jane/Bob about my BP', 'ask [name] about my BP'],
    ['control: a title glued to a name by its full stop', 'ask Dr.Lee about my BP', 'ask [name] about my BP'],
    ['control: a name and its apostrophe s', "Alice's GP says my LDL is high", '[name] GP says my LDL is high'],
    ['control: a name and a curly apostrophe s', 'Alice’s GP says my LDL is high', '[name] GP says my LDL is high'],
    ['control: a name typed with a combining accent', 'ask Rene\u0301e about my BP', 'ask [name] about my BP'],
    ['control: a place with a joining word between hyphens', 'I moved to Rio-de-Janeiro and my TSH is 4.1', 'I moved to [place] and my TSH is 4.1'],
    ['control: a name with an apostrophe and a hyphen', "Mary O'Brien-Jones says I need iron", '[name] says I need iron'],
  ])('keeps %s', async (_, q, a) => {
    expect(await scrub(q, a)).toBe(a);
  });
});
