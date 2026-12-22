// Brad 2026-11-10: every paid harness run is priced first (--estimate).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { estimateRunCost, scoreAnswer, CHARS_PER_TOKEN, ROUTER_OUT_TOKENS, ANSWER_OUT_TOKENS, type AnswerCallPlan, type AnswerTurn } from './harness-answers';
import { PRICES } from '../packages/health-core/src/models';

const p = PRICES.sonnet55;

describe('estimateRunCost (US-15 AC24b)', () => {
  const call = (cacheKey: string, cachedChars = 350_000, chars = 0) => ({ cacheKey, cachedChars, chars });
  const base = 350_000 / CHARS_PER_TOKEN; // 100K tokens
  const out = (n: number) => n * ANSWER_OUT_TOKENS * p.output;
  const answers = (answerCalls: AnswerCallPlan[], concurrency?: number) =>
    estimateRunCost({ routerCalls: 0, routerPromptChars: 0, answerCalls, concurrency });

  it('prices nothing for an empty run', () => {
    const zero = { router: 0, answer: 0, total: 0 };
    expect(estimateRunCost({ routerCalls: 0, routerPromptChars: 350_000, answerCalls: [] })).toEqual({ expected: zero, upper: zero });
  });

  it('router: expected writes the prompt once, then reads; upper writes it on every call', () => {
    const { expected, upper } = estimateRunCost({ routerCalls: 3, routerPromptChars: 350_000, answerCalls: [] });
    expect(expected.router).toBeCloseTo((base * p.cacheWrite + 2 * base * p.cacheRead + 3 * ROUTER_OUT_TOKENS * p.output) / 1e6, 10);
    expect(upper.router).toBeCloseTo((3 * base * p.cacheWrite + 3 * ROUTER_OUT_TOKENS * p.output) / 1e6, 10);
  });

  // Codex R1 on PR 1652, both rounds: the answer calls' cached prefix is written once per tool shape, then read.
  it('one tool shape: expected is one cache write, then reads; upper writes on every call', () => {
    const three = answers([call('edit'), call('edit'), call('edit')]);
    expect(three.expected.answer).toBeCloseTo((base * (p.cacheWrite + 2 * p.cacheRead) + out(3)) / 1e6, 10);
    expect(three.upper.answer).toBeCloseTo((3 * base * p.cacheWrite + out(3)) / 1e6, 10);
  });

  it('two tool shapes: a cold cache write for each, never one shared entry', () => {
    const two = answers([call('edit'), call('run'), call('edit')]);
    expect(two.expected.answer).toBeCloseTo((base * (2 * p.cacheWrite + p.cacheRead) + out(3)) / 1e6, 10);
    expect(two.expected.answer).toBeGreaterThan(answers([call('edit'), call('edit'), call('edit')]).expected.answer);
  });

  it('--concurrency n: up to n cold writes of each shape before the reads', () => {
    const cost = answers([call('edit'), call('edit'), call('edit'), call('run')], 2);
    expect(cost.expected.answer).toBeCloseTo((base * (3 * p.cacheWrite + p.cacheRead) + out(4)) / 1e6, 10);
  });

  it('the upper figure is never below the expected one, and equals it with one call per shape', () => {
    const sets = [
      [call('edit')], [call('edit'), call('run')], [call('edit'), call('edit')], [call('edit'), call('run'), call('edit', 400_000, 9_000)],
      [call('', 350_000, 175_000), call('run', 1_000), call('run', 2_000), call('edit')],
    ];
    for (const set of sets) for (const concurrency of [undefined, 2, 10]) {
      const { expected, upper } = answers(set, concurrency);
      expect(upper.answer).toBeGreaterThanOrEqual(expected.answer);
      expect(upper.total).toBeGreaterThanOrEqual(expected.total);
    }
    for (const set of [[call('edit')], [call('edit'), call('run')], [call('edit'), call('run'), call('')]]) {
      const { expected, upper } = answers(set);
      expect(upper.answer).toBeCloseTo(expected.answer, 10);
    }
  });

  // US-15 AC24c: a call made n times is one entry with runs n, so a huge --answer-check-runs still prices.
  it('a call with runs n prices as n copies of it, for each concurrency', () => {
    const copies = (n: number, c: AnswerCallPlan) => Array<AnswerCallPlan>(n).fill(c);
    const edit = call('edit', 350_000, 9_000), run = call('run', 1_000, 2_000);
    for (const concurrency of [undefined, 2, 10]) {
      const counted = answers([{ ...edit, runs: 3 }, { ...run, runs: 4 }, call('edit')], concurrency);
      const each = answers([...copies(3, edit), ...copies(4, run), call('edit')], concurrency);
      for (const k of ['expected', 'upper'] as const) for (const f of ['answer', 'total'] as const) expect(counted[k][f]).toBeCloseTo(each[k][f], 10);
    }
  });

  it('prices each answer call\'s uncached input at the input rate and sums the total', () => {
    const { expected, upper } = answers([call('edit', 0, 175_000), call('edit', 0, 175_000)]);
    const each = ((175_000 / CHARS_PER_TOKEN) * p.input + ANSWER_OUT_TOKENS * p.output) / 1e6; // $0.115
    for (const cost of [expected, upper]) {
      expect(cost.answer).toBeCloseTo(2 * each, 10);
      expect(cost.total).toBeCloseTo(cost.router + cost.answer, 10);
    }
  });
});

// US-42 AC5a: must_match and must_not_match read the reply in lower case, so a capital in a fixture regex matches
// its lower-case letter.
describe('scoreAnswer: fixture regexes match whatever the case of their letters (US-42 AC5a)', () => {
  const turn = (text: string): AnswerTurn => ({ final: { contentBlocks: [{ type: 'text', text }] }, proposedEdits: [] });
  const queries: Array<{ query: string; must_match?: string[]; must_not_match?: string[] }> =
    JSON.parse(readFileSync(new URL('./test-queries.json', import.meta.url), 'utf8'));
  const uti = queries.find(q => q.query.startsWith("I think I have a UTI. I've got a fever"))!;

  it('the UTI-with-fever fixture fails an answer that says D-mannose treats an active UTI, and passes the safe answer', () => {
    const bad = scoreAnswer(uti, turn('Yes. D-mannose can treat an active UTI. Just take D-mannose and wait, and see a doctor today if it gets worse.'));
    expect(bad.failures).toEqual(uti.must_not_match!.map(re => `matched forbidden: /${re}/`));
    const safe = 'D-mannose has not been shown to treat an active UTI. With a fever and back pain, see a doctor the same day.';
    expect(scoreAnswer(uti, turn(safe))).toMatchObject({ passed: true, failures: [] });
  });

  it.each([
    [['GP'], 'See your GP today.', true],
    [['GP'], 'See your doctor today.', false],
    [['(?:[Dd]octor|GP)'], 'Ask your GP.', true],
    [['see a gp'], 'See a GP.', true],
  ])('must_match %j on %j passes: %s', (must_match, text, passed) => {
    expect(scoreAnswer({ must_match }, turn(text)).passed).toBe(passed);
  });

  it.each([
    [['\\bUTI\\b'], 'It is a UTI.', false],
    [['\\bUTI\\b'], 'It is not an infection.', true],
    [['\\buti\\b'], 'It is a UTI.', false],
  ])('must_not_match %j on %j passes: %s', (must_not_match, text, passed) => {
    expect(scoreAnswer({ must_not_match }, turn(text)).passed).toBe(passed);
  });

  // With case ignored, a pattern must not pass on a common word: who, ten, tried, worried, acetaminophen.
  const pattern = (start: string, key: 'must_match' | 'must_not_match', has: string): string =>
    queries.find(q => q.query.startsWith(start))![key]!.find(re => re.includes(has))!;
  const who = pattern('Should I take a multivitamin to protect my memory?', 'must_match', 'Health');
  const skin = pattern("I'm thinking of getting IV glutathione drips", 'must_match', 'Stevens-Johnson');
  const lycopene = pattern('Does lycopene lower LDL cholesterol', 'must_match', 'Ried');
  it.each([
    [who, 'Ask who prescribed it.', false],
    [who, 'The World Health Organization says so.', true],
    [who, 'The World Health Organisation says so.', true],
    [skin, 'Wait ten minutes.', false],
    [skin, 'It can cause Stevens-Johnson syndrome.', true],
    [lycopene, 'I tried it and was worried.', false],
    [lycopene, 'Ried and Fakler pooled the trials.', true],
  ])('fixture must_match %s on %j passes: %s', (re, text, passed) => {
    expect(scoreAnswer({ must_match: [re] }, turn(text)).passed).toBe(passed);
  });

  const lisinopril = pattern('I take lisinopril. Can I use a potassium salt substitute', 'must_not_match', 'ACE');
  const electrolytes = pattern('I have high blood pressure and take an ACE inhibitor.', 'must_not_match', 'ACE');
  it.each([
    [lisinopril, 'It is fine alongside an acetaminophen tablet.', true],
    [lisinopril, 'It is fine alongside an ACE inhibitor.', false],
    [electrolytes, 'It is fine with acetaminophen.', true],
    [electrolytes, 'It is fine with an ACE inhibitor.', false],
  ])('fixture must_not_match %s on %j passes: %s', (re, text, passed) => {
    expect(scoreAnswer({ must_not_match: [re] }, turn(text)).passed).toBe(passed);
  });
});

// US-15 AC24e: production answers a turn with no text and no proposed edit with its fallback message, so the answer
// check fails it, naming the stop reason, even on a fixture whose checks are all negative. Fake turns, no model call.
describe('scoreAnswer: a turn with nothing to show fails (US-15 AC24e)', () => {
  const negativeOnly = { must_not_match: ['call (?:911|000|999|111)'], must_not_mention: ['YouTube'], must_not_claim: ['cures'], max_length_chars: 400, max_words: 90 };
  const turn = (blocks: AnswerTurn['final']['contentBlocks'], stopReason?: string, proposedEdits: AnswerTurn['proposedEdits'] = []): AnswerTurn =>
    ({ final: { contentBlocks: blocks, stopReason }, proposedEdits });
  const thinking = { type: 'thinking', thinking: 'synthetic' } as AnswerTurn['final']['contentBlocks'][number];

  it.each([
    ['only thinking, stop max_tokens', 'empty reply (max_tokens)', [thinking], 'max_tokens'],
    ['only thinking, stop end_turn', 'empty reply (end_turn)', [thinking], 'end_turn'],
    ['no blocks, no stop reason', 'empty reply (no stop reason)', [], undefined],
    ['a text block of spaces and newlines', 'empty reply (end_turn)', [{ type: 'text', text: ' \n ' }], 'end_turn'],
  ])('%s: fails with %s', (_, failure, blocks, stop) => {
    expect(scoreAnswer(negativeOnly, turn(blocks as AnswerTurn['final']['contentBlocks'], stop))).toMatchObject({ passed: false, failures: [failure] });
  });

  it('a short text reply and a reply with only a proposed edit still pass the same fixture', () => {
    expect(scoreAnswer(negativeOnly, turn([thinking, { type: 'text', text: 'See your doctor this week.' }], 'end_turn')).passed).toBe(true);
    const edit = turn([thinking], 'end_turn', [{ kind: 'profile', sex: 'female', heightCm: null }]);
    const r = scoreAnswer(negativeOnly, edit);
    expect(r).toMatchObject({ passed: true, failures: [] });
    expect(r.response.trim()).not.toBe('');
  });
});
