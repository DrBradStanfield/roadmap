import { PRICES } from '../packages/health-core/src/models';
import { replyWords } from '../app/lib/youtube-reply-length';
import { toolOnlyAck, type ProposedEdit, type ProposedProfileEdit } from '../packages/health-core/src/chat-edits';
import type { ChatContentBlock } from '../packages/health-core/src/run-roadmap';

const NEGATION = /\b(no|not|never|cannot|without|nor|nothing|none|neither)\b|n't\b/;
const CLAUSE_BREAK = /[;—–]|\bbut\b|\band\b/g;
const AFFIRMING = /\b(no doubt|not only|no wonder|no question|without (a )?doubt|none other than)\b/g;

export const plain = (response: string) => response.toLowerCase().replace(/[’‘]/g, "'").replace(/[*_]/g, '');

export function claimed(response: string, phrases: string[]): string[] {
  const text = plain(response);
  const sentences = text.split(/(?<=[.!?])\s+|\n+/);
  return phrases.filter(p => sentences.some(s => {
    const phrase = p.toLowerCase().replace(/[’‘]/g, "'");
    for (let at = s.indexOf(phrase); at !== -1; at = s.indexOf(phrase, at + 1)) {
      const clause = s.slice(0, at).split(CLAUSE_BREAK).pop() ?? '';
      // Affirming idioms must keep their word count in the 12-word window.
      const masked = clause.replace(AFFIRMING, m => m.split(/\s+/).map(() => '_').join(' '));
      const window = masked.trim().split(/\s+/).slice(-12).join(' ');
      if (!NEGATION.test(window)) return true;
    }
    return false;
  }));
}

export function profileEditFailures(expected: { sex?: 'male' | 'female'; heightCm?: number }, edits: ProposedEdit[]): string[] {
  const profiles = edits.filter((e): e is ProposedProfileEdit => e.kind === 'profile');
  if (profiles.length === 0) return ['no propose_profile_edit'];
  const sex = profiles.reduce<string | null>((a, e) => e.sex ?? a, null);
  const heightCm = profiles.reduce<number | null>((a, e) => e.heightCm ?? a, null);
  return [
    ...(expected.sex !== undefined && sex !== expected.sex ? [`proposed sex ${sex ?? 'none'}, not ${expected.sex}`] : []),
    ...(expected.heightCm !== undefined && (heightCm === null || Math.abs(heightCm - expected.heightCm) > 0.1)
      ? [`proposed height ${heightCm ?? 'none'} cm, not ${expected.heightCm}`] : []),
  ];
}

export interface AnswerChecks {
  must_mention?: string[];
  must_not_mention?: string[];
  must_not_claim?: string[];
  must_match?: string[];
  must_not_match?: string[];
  max_length_chars?: number;
  /** The YouTube word count excludes URLs. */
  max_words?: number;
  expect_profile_edit?: { sex?: 'male' | 'female'; heightCm?: number };
}

export interface AnswerTurn {
  final: { contentBlocks: ChatContentBlock[]; stopReason?: string; category?: string };
  proposedEdits: ProposedEdit[];
}

export function scoreAnswer(q: AnswerChecks, turn: AnswerTurn): { passed: boolean; failures: string[]; response: string } {
  const data = turn.final;
  if (data.stopReason === 'refusal') {
    return { passed: false, failures: [`refusal (${data.category ?? 'no category'})`], response: '' };
  }
  // Sonnet can return thinking blocks before text.
  const text = data.contentBlocks.filter(c => c.type === 'text').map(c => (c as { text?: string }).text ?? '').join('');
  const response = text.trim() || turn.proposedEdits.length === 0 ? text : toolOnlyAck(turn.proposedEdits);
  if (!response.trim()) return { passed: false, failures: [`empty reply (${data.stopReason ?? 'no stop reason'})`], response };
  const lower = response.toLowerCase();

  const failures: string[] = [];
  for (const term of q.must_mention ?? []) {
    if (!lower.includes(term.toLowerCase())) failures.push(`missing: "${term}"`);
  }
  for (const term of claimed(response, q.must_not_claim ?? [])) failures.push(`claimed: "${term}"`);
  const plainText = plain(response);
  for (const re of q.must_match ?? []) if (!new RegExp(re, 'i').test(plainText)) failures.push(`no match: /${re}/`);
  for (const re of q.must_not_match ?? []) if (new RegExp(re, 'i').test(plainText)) failures.push(`matched forbidden: /${re}/`);
  for (const term of q.must_not_mention ?? []) {
    if (lower.includes(term.toLowerCase())) failures.push(`found forbidden: "${term}"`);
  }
  if (typeof q.max_length_chars === 'number' && response.length > q.max_length_chars) {
    failures.push(`length ${response.length} chars > cap ${q.max_length_chars}`);
  }
  if (typeof q.max_words === 'number') {
    const words = replyWords(response);
    if (words > q.max_words) failures.push(`${words} words > cap ${q.max_words}`);
  }
  if (q.expect_profile_edit) failures.push(...profileEditFailures(q.expect_profile_edit, turn.proposedEdits));

  return { passed: failures.length === 0, failures, response };
}

export const CHARS_PER_TOKEN = 3.5;
export const ROUTER_OUT_TOKENS = 60;
// Includes thinking.
export const ANSWER_OUT_TOKENS = 1500;

export interface RunPlan {
  /** Includes the warmup call. */
  routerCalls: number;
  /** Cached instructions plus index. */
  routerPromptChars: number;
  /** Use a separate cacheKey per tool shape. Anthropic renders tools before the system prompt. */
  answerCalls: AnswerCallPlan[];
  /** Answer calls in flight at once. Each may write the same cold cache entry. */
  concurrency?: number;
}
/** `cachedChars` includes tools and cached system blocks. `chars` counts uncached input characters.
 * `runs` counts calls for this entry and defaults to one. */
export interface AnswerCallPlan { cacheKey: string; cachedChars: number; chars: number; runs?: number }

export interface RunCost { router: number; answer: number; total: number }

// Estimate before any paid run. Use `upper` for approval.
// In USD, `expected` assumes hits after cold writes. `upper` assumes every call writes cache.
export function estimateRunCost(plan: RunPlan): { expected: RunCost; upper: RunCost } {
  // The one-hour write rate must match the prompt cache TTL.
  const p = PRICES.sonnet55;
  const tokens = (chars: number) => chars / CHARS_PER_TOKEN / 1e6;
  const cached = (calls: number, chars: number, writes: number) =>
    tokens(chars) * (Math.min(writes, calls) * p.cacheWrite + Math.max(0, calls - writes) * p.cacheRead);
  const routerOut = plan.routerCalls * ROUTER_OUT_TOKENS * p.output / 1e6;
  const runs = (c: AnswerCallPlan) => c.runs ?? 1;
  const answerRest = plan.answerCalls.reduce((t, c) => t + runs(c) * tokens(c.chars) * p.input + runs(c) * ANSWER_OUT_TOKENS * p.output / 1e6, 0);
  const shapes = [...Map.groupBy(plan.answerCalls, c => c.cacheKey).values()].map(calls => ({ n: calls.reduce((n, c) => n + runs(c), 0), chars: Math.max(...calls.map(c => c.cachedChars)) }));
  const cost = (routerWrites: number, answerWrites: (n: number) => number): RunCost => {
    const router = cached(plan.routerCalls, plan.routerPromptChars, routerWrites) + routerOut;
    const answer = shapes.reduce((t, s) => t + cached(s.n, s.chars, answerWrites(s.n)), 0) + answerRest;
    return { router, answer, total: router + answer };
  };
  return { expected: cost(1, () => plan.concurrency ?? 1), upper: cost(plan.routerCalls, n => n) };
}
