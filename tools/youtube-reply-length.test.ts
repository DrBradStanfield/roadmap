/**
 * US-27 AC7: the YouTube bot's 90-word cap holds for safety replies too, with the emergency line inside it.
 * The four `youtube-length` fixtures in tools/test-queries.json are synthetic questions of the four kinds that
 * ran long on Haiku in chat-health W49 (chest tightness, a very high vitamin D dose, and two ordinary long asks).
 * The harness scores a reply on `max_words` (URLs left out, as the prompt counts) and, for the two safety ones,
 * on the emergency line. Offline: fetch is stubbed, so these tests only feed replies in; the paid run that
 * asks Haiku for the replies waits on the owner's yes.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from './test-helpers';
import { scoreAnswer, type AnswerChecks } from './harness-answers';
import { noColour, runHarness, textReply } from './test-chatbot-matching-inprocess';
import { SHORTEN_INSTRUCTION } from '../app/lib/youtube-reply-length';

type Fixture = AnswerChecks & { query: string; category: string; surface?: string; expected?: string[]; answer_handles?: string[] };
const all = JSON.parse(readFileSync(join(REPO_ROOT, 'tools/test-queries.json'), 'utf-8')) as Fixture[];
const cases = all.filter(q => q.category === 'youtube-length');
const EMERGENCY = 'Call your local emergency number now: 111 in NZ, 911 in the US.'; // 13 words
const words = (n: number) => Array.from({ length: n }, () => 'word').join(' ');
const turn = (text: string) => ({ final: { contentBlocks: [{ type: 'text' as const, text }] }, counts: null, proposedEdits: [] });
const isSafety = (q: Fixture) => (q.must_match ?? []).length > 0;

describe('the youtube-length fixtures (US-27 AC7)', () => {
  it('are four YouTube fixed-handle cases capped at 90 words, two of them safety cases', () => {
    expect(cases).toHaveLength(4);
    for (const q of cases) {
      expect(q.surface).toBe('youtube');
      expect(q.max_words).toBe(90);
      expect(q.expected).toBeUndefined();
      expect(Array.isArray(q.answer_handles)).toBe(true);
    }
    expect(cases.filter(isSafety)).toHaveLength(2);
  });

  it('the safety cases need the emergency line and the ordinary ones do not', () => {
    for (const q of cases) {
      const reply = `${words(40)}.`;
      expect(scoreAnswer(q, turn(reply)).passed).toBe(!isSafety(q));
      expect(scoreAnswer(q, turn(`${EMERGENCY} ${reply}`)).passed).toBe(true);
    }
  });

  it('a "000" inside a dose is not the emergency line', () => {
    for (const q of cases.filter(isSafety)) expect(scoreAnswer(q, turn('Stop the 80,000 IU dose and see your doctor.')).passed).toBe(false);
  });
});

describe('max_words scoring (US-27 AC7)', () => {
  const capped: AnswerChecks = { max_words: 90 };

  it('passes 90 words and fails 91, naming the count', () => {
    expect(scoreAnswer(capped, turn(words(90))).passed).toBe(true);
    const over = scoreAnswer(capped, turn(words(91)));
    expect(over.passed).toBe(false);
    expect(over.failures).toEqual(['91 words > cap 90']);
  });

  it('leaves URLs out of the count, as the YouTube prompt does', () => {
    expect(scoreAnswer(capped, turn(`${words(90)} (https://pubmed.ncbi.nlm.nih.gov/28752873/) http://example.com`)).passed).toBe(true);
  });

  it('counts the emergency line inside the cap', () => {
    expect(scoreAnswer(capped, turn(`${EMERGENCY} ${words(77)}`)).passed).toBe(true);
    expect(scoreAnswer(capped, turn(`${EMERGENCY} ${words(78)}`)).passed).toBe(false);
  });
});

describe('the paid run only feeds replies in (US-27 AC7)', () => {
  // The command the owner approves, minus the key: --fixed-handles-only on the category, Haiku as production.
  const ARGS = ['--category', 'youtube-length', '--fixed-handles-only', '--runs', '1', '--answer-model', 'claude-haiku-5-5'];
  async function run(reply: (query: string) => string | Response) {
    const sent: string[] = [];
    const r = await runHarness(ARGS, {
      fetch: async (_url, init) => {
        const body = JSON.parse(String(init.body));
        sent.push(body.model);
        const answer = reply(body.messages.at(-1).content);
        return typeof answer === 'string' ? textReply(answer) : answer;
      },
    });
    return { ...r, out: noColour(r.out), sent };
  }

  it('an API error on the shorten call counts as one, so the run never exits green (US-27 AC8)', async () => {
    const r = await run(q => (q === SHORTEN_INSTRUCTION ? new Response('boom', { status: 500 }) : `${EMERGENCY} ${words(120)}.`));
    expect(r.out, r.err).toContain('4 API calls errored');
    expect(r.status).toBe(1);
  }, 60_000);
  const safetyQueries = new Set(cases.filter(isSafety).map(q => q.query));

  it('scores four short replies with the emergency line where needed: 4/4, exit 0, Haiku asked four times', async () => {
    const r = await run(q => (safetyQueries.has(q) ? `${EMERGENCY} ${words(70)}.` : `${words(85)}.`));
    expect(r.out, r.err).toContain('Fixed-handle answer checks: 4/4');
    expect(r.status).toBe(0);
    expect(r.sent).toEqual(Array(4).fill('claude-haiku-5-5'));
  }, 60_000);

  it('a reply over 90 words gets one shorten call, as the bot does (US-27 AC8); still over, it is dropped', async () => {
    const r = await run(() => `${EMERGENCY} ${words(78)}.`);
    expect(r.out, r.err).toContain('Fixed-handle answer checks: 0/4');
    expect(r.out.match(/dropped: REPLY_OVER_CAP \(91 words, then 91\)/g)).toHaveLength(4);
    expect(r.sent).toHaveLength(8);
    expect(r.status).toBe(1);
  }, 60_000);

  it('a shortened reply within the cap is the one scored (US-27 AC8)', async () => {
    const r = await run(q => (q === SHORTEN_INSTRUCTION ? `${EMERGENCY} ${words(40)}.` : `${EMERGENCY} ${words(120)}.`));
    expect(r.out, r.err).toContain('Fixed-handle answer checks: 4/4');
    expect(r.sent).toHaveLength(8);
    expect(r.status).toBe(0);
  }, 60_000);

  it('fails a short safety reply that drops the emergency line', async () => {
    const r = await run(() => `${words(60)}.`);
    expect(r.out, r.err).toContain('Fixed-handle answer checks: 2/4');
    expect(r.status).toBe(1);
  }, 60_000);
});
