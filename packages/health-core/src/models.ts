export const CHAT_MODEL = 'claude-sonnet-5-6';
// YouTube uses this for its answer and router. Haiku's cache is separate from Sonnet's.
export const YOUTUBE_MODEL = 'claude-haiku-5-5';
export const ROUTER_MODEL = 'claude-sonnet-5-5';
export const CLASSIFIER_MODEL = 'claude-haiku-5-5';
// Server and BYOK uploads share this model.
export const EXTRACTION_MODEL = 'claude-haiku-5-5';

/** `max_tokens` caps thinking plus answer together. */
export const CHAT_MAX_TOKENS = 4096;
export const CHAT_EFFORT: Effort = 'medium';

export type Effort = 'low' | 'medium' | 'high';

// The default is 5 minutes. A cache read refreshes the hour for free.
export const PROMPT_CACHE = { type: 'ephemeral', ttl: '1h' } as const;

const isSonnet55 = (model: string) => model.startsWith('claude-sonnet-5-5');
const isHaiku55 = (model: string) => model.startsWith('claude-haiku-5-5');
const isSonnet5Family = (model: string) => /^claude-sonnet-5(-|$)/.test(model);

/**
 * Sonnet 5 models and Haiku 5.5 reject non-default sampling parameters.
 * Sonnet 5.5 rejects `disabled`; 5.6 cannot turn thinking off. Haiku 5.5 thinks unless told `disabled`.
 */
export function modelParams(model: string, maxTokens: number, thinking: 'off' | Effort = 'off'): Record<string, unknown> {
  if (!isSonnet5Family(model) && !isHaiku55(model)) throw new Error(`modelParams: no request shape for ${model}`);
  if (thinking === 'off' && model.startsWith('claude-sonnet-5-6')) throw new Error(`modelParams: ${model} cannot turn thinking off`);
  if (thinking === 'off') return { model, max_tokens: maxTokens, thinking: { type: isSonnet55(model) ? 'between_tools' : 'disabled' } };
  return {
    model,
    max_tokens: Math.max(maxTokens, 1024),
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort: thinking },
  };
}

/** Bounded for telemetry: Anthropic's `stop_details.category` set is open, so unknown values map to 'other'. */
const REFUSAL_CATEGORIES = ['cyber', 'bio', 'frontier_llm', 'reasoning_extraction', 'general_harms', 'other'] as const;
export type RefusalCategory = typeof REFUSAL_CATEGORIES[number];
export const toRefusalCategory = (category: unknown): RefusalCategory =>
  (REFUSAL_CATEGORIES as readonly string[]).includes(category as string) ? category as RefusalCategory : 'other';

import type { ExtractionStopCode } from './import-hints';
export { EXTRACTION_STOP_CODES, type ExtractionStopCode } from './import-hints';
// Retrying an unchanged refusal or token-limited extraction can hit the same stop.
export const extractionStopCode = (stopReason: string | undefined): ExtractionStopCode | undefined =>
  stopReason === 'refusal' ? 'refused' : stopReason === 'max_tokens' ? 'too_long' : undefined;

/** Fixed text: the model's partial answer is never shown. */
export const REFUSAL_RESPONSES = {
  clinical: "I can't help with that here. Please raise it with your doctor or pharmacist.",
  request: "I can't help with that request.",
} as const;

export const refusalLine = (category: RefusalCategory) =>
  category === 'bio' || category === 'general_harms' || category === 'other' ? REFUSAL_RESPONSES.clinical : REFUSAL_RESPONSES.request;

export const Classification = {
  ROUTE: 'ROUTE',
  GREETING: 'GREETING',
  PRODUCT: 'PRODUCT',
  ACCOUNT: 'ACCOUNT',
  /** Reading back or correcting the user's own numbers. Interpretation stays ROUTE. */
  MEASUREMENT: 'MEASUREMENT',
  /** Promotes a seller, shop or product and asks nothing. Without this label Haiku’s "SPAM" parses as ERROR. */
  SPAM: 'SPAM',
  ERROR: 'ERROR',
} as const;

export type Classification = typeof Classification[keyof typeof Classification];

export const SILENT_ON_YOUTUBE: ReadonlySet<Classification> = new Set([Classification.GREETING, Classification.SPAM]);

const VALID_CLASSIFICATIONS: ReadonlyArray<Classification> = [
  Classification.ROUTE,
  Classification.GREETING,
  Classification.PRODUCT,
  Classification.ACCOUNT,
  Classification.MEASUREMENT,
  Classification.SPAM,
];

/** Haiku 5.5 used all 8 tokens for 'MEASUREMENT'. A truncated label falls back to ERROR and fires the router. */
export const CLASSIFIER_MAX_TOKENS = 16;

// Text after the first word must not turn a good label into ERROR.
export function parseClassification(raw: string): Classification {
  const cleaned = raw.toUpperCase().match(/[A-Z]+/)?.[0] ?? '';
  return VALID_CLASSIFICATIONS.find(valid => valid === cleaned) ?? Classification.ERROR;
}

// An absent flag must use its default. Reading args[0] can start zero workers and report a pass.
export function getArg(args: string[], flag: string, defaultValue: string): string {
  const idx = args.indexOf(flag);
  const value = idx >= 0 && args[idx + 1];
  return value || defaultValue;
}

export interface CallStat {
  ms: number;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}

interface Usage {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  output_tokens?: number;
}

// USD per million tokens. Haiku 5.5 rates are for prompts <= 100K tokens. cacheWrite is the 1-hour rate.
export const PRICES = {
  haiku55: { input: 0.10, output: 0.50, cacheRead: 0.01, cacheWrite: 0.20 },
  sonnet55: { input: 2, output: 10, cacheRead: 0.10, cacheWrite: 4 },
};

export function toStat(ms: number, u: Usage | undefined): CallStat {
  return {
    ms,
    input: u?.input_tokens ?? 0,
    cacheRead: u?.cache_read_input_tokens ?? 0,
    cacheWrite: u?.cache_creation_input_tokens ?? 0,
    output: u?.output_tokens ?? 0,
  };
}

function pct(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const value = sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
  if (value === undefined) throw new Error('Percentile needs a sample');
  return value;
}

export function summaryLine(label: string, model: string, thinkingOff: boolean, pass: number, n: number, stats: CallStat[], apiErrors: number): string {
  const ms = stats.map(s => s.ms).sort((a, b) => a - b);
  const sum = (k: keyof CallStat) => stats.reduce((t, s) => t + s[k], 0);
  const tok = { input: sum('input'), cacheRead: sum('cacheRead'), cacheWrite: sum('cacheWrite'), output: sum('output') };
  const p = isHaiku55(model) ? PRICES.haiku55 : PRICES.sonnet55;
  const cost = (tok.input * p.input + tok.output * p.output + tok.cacheRead * p.cacheRead + tok.cacheWrite * p.cacheWrite) / 1e6;
  const arm = thinkingOff ? 'thinking-off' : 'effort-low';
  return `SUMMARY ${label} model=${model} arm=${arm} pass=${pass}/${n} (${(100 * pass / n).toFixed(1)}%) ` +
    `calls=${stats.length} apiErrors=${apiErrors} p50=${pct(ms, 0.5)}ms p90=${pct(ms, 0.9)}ms ` +
    `tokens in=${tok.input} cacheRead=${tok.cacheRead} cacheWrite=${tok.cacheWrite} out=${tok.output} ` +
    `cost=$${cost.toFixed(4)} per1000calls=$${stats.length ? (1000 * cost / stats.length).toFixed(3) : '0'}`;
}
