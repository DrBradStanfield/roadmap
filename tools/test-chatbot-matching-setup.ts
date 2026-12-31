import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { CHAT_MODEL, ROUTER_MODEL as PRODUCTION_ROUTER_MODEL, getArg as getArgOf, type CallStat } from '../packages/health-core/src/models';
import { loadBlogArticle, loadMatchedContent } from '../app/lib/matched-content';
import { routerView, routerIndexBlock, ROUTER_SUMMARY_MAX_CHARS } from '../app/lib/router-view';
import type { BlogIndexEntry } from '../app/lib/blog-index.server';
import { loadSurfaces, surfaceOf, youtubeTurn } from './chatbot-surfaces';
import { chatEditToolsFor } from '../packages/health-core/src/chat-tools';
import { estimateRunCost } from './harness-answers';
import { positiveInt } from './search-knowledge';
import { EMPTY_CHAT_CONTEXT, buildSystemBlocks, resolveChatContext } from '../app/lib/chat.server';
import { healthInputSchema } from '../packages/health-core/src/validation';
import { PRODUCTS_BLOCK_FILES } from '../app/lib/chat-products-block';
import { flagError } from './harness-flags';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
if (path.resolve(process.cwd()) !== REPO_ROOT) { console.error(`Run from the repo root (${REPO_ROOT}): the article loader reads from the working directory.`); process.exit(1); }

const args = process.argv.slice(2);

const getArg = (flag: string, defaultValue: string) => getArgOf(args, flag, defaultValue);
const countArg = (flag: string, defaultValue: string) => {
  try {
    return positiveInt(flag, args.includes(flag) ? args[args.indexOf(flag) + 1] : defaultValue);
  } catch (error) {
    console.error(`Error: ${(error as Error).message}`);
    process.exit(1);
  }
};

export const runs = countArg('--runs', '3');
export const varianceThreshold = parseFloat(getArg('--variance-threshold', '0.05'));
export const concurrency = countArg('--concurrency', '1');
export const verbose = args.includes('--verbose');
const categoryFilter = args.includes('--category') ? getArg('--category', '') : null;
const sourceFilter = args.includes('--source') ? getArg('--source', '') : null;
export const fixedHandlesOnly = args.includes('--fixed-handles-only');
const includePending = args.includes('--include-pending');
export const answerCheckMode = args.includes('--answer-check') || fixedHandlesOnly;
export const answerCheckRuns = countArg('--answer-check-runs', String(runs));
const estimateOnly = args.includes('--estimate');

const badArgs = flagError(args);
if (badArgs) { console.error(`Error: ${badArgs}`); process.exit(1); }

// The test key isolates spend. The fallback shares production billing.
export const apiKey = process.env.ANTHROPIC_TEST_API_KEY || process.env.ANTHROPIC_API_KEY;
if (!apiKey && !estimateOnly) {
  console.error('Error: ANTHROPIC_TEST_API_KEY or ANTHROPIC_API_KEY must be set');
  process.exit(1);
}
const usingTestKey = !!process.env.ANTHROPIC_TEST_API_KEY;
if (!estimateOnly) console.log(`Using ${usingTestKey ? 'ANTHROPIC_TEST_API_KEY (test workspace)' : 'ANTHROPIC_API_KEY (production key — billing shared with prod)'}`);

export const ANSWER_MODEL = getArg('--answer-model', CHAT_MODEL);

const ANSWER_FILES = ['app/lib/chat-system-prompt.md', 'health_roadmap_algorithm.md', ...Object.values(PRODUCTS_BLOCK_FILES)];
const readable = (f: string) => { try { return fs.readFileSync(path.join(REPO_ROOT, f), 'utf-8').trim() !== ''; } catch { return false; } };
if (answerCheckMode && !ANSWER_FILES.every(readable)) {
  console.error(`Error: --answer-check requires ${ANSWER_FILES.join(', ')}`);
  process.exit(1);
}

export const ROUTER_MODEL = getArg('--model', PRODUCTION_ROUTER_MODEL);
export const thinkingOff = !args.includes('--effort-low');
export const callStats: CallStat[] = [];
export const answerStats: CallStat[] = [];

const indexPathArg = args.includes('--index') ? getArg('--index', '') : null;
// An index override still loads matched articles from the real Markdown files.
const INDEX_PATH = indexPathArg
  ? path.resolve(indexPathArg)
  : path.join(REPO_ROOT, 'docs/blog/index.json');

export const FULL_INDEX = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf-8')) as BlogIndexEntry[];
export const FULL_HANDLES = new Set(FULL_INDEX.map(e => e.handle));
export const BLOG_INDEX: BlogIndexEntry[] = routerView(FULL_INDEX);

export const VALID_HANDLES = new Set(BLOG_INDEX.map(e => e.handle));

const SUMMARY_CAP = args.includes('--summary-cap') ? parseInt(getArg('--summary-cap', String(ROUTER_SUMMARY_MAX_CHARS)), 10) : ROUTER_SUMMARY_MAX_CHARS;

export const ROUTER_INDEX_BLOCK = routerIndexBlock(BLOG_INDEX, SUMMARY_CAP);

// Must mirror {{ENTRY_COUNT}} substitution in app/lib/chat-system-prompt.server.ts.
export const ROUTER_PROMPT = fs
  .readFileSync(path.join(REPO_ROOT, 'app/lib/chat-router-prompt.md'), 'utf-8')
  .replace(/\{\{ENTRY_COUNT\}\}/g, String(BLOG_INDEX.length));

export interface TestQuery {
  query: string;
  // One expected handle must appear in every run. An empty array requires no routing.
  expected: string[];
  category: string;
  source?: string;
  notes?: string;
  // A forbidden handle in any run fails the case, even alongside an expected one.
  must_not_route?: string[];
  must_mention?: string[];
  must_not_mention?: string[];
  // Only negation in the preceding 12 words of the same clause can excuse a claim.
  must_not_claim?: string[];
  // Both regex lists use lowercase text with straight quotes and Markdown * and _ removed.
  must_match?: string[];
  must_not_match?: string[];
  max_length_chars?: number;
  max_words?: number;          // Whitespace-split word cap, excluding URLs.
  answer_handles?: string[];   // Fixed-handle answer check (omits expected).
  // Defaults to the doctor's posture.
  surface?: 'doctor' | 'brand' | 'youtube';
  saved_chat?: 'none' | 'question-rows' | 'transcript' | 'discord' | 'youtube';
  // The YouTube video's companion post.
  youtube_video?: string;
  // Only made-up widget data. Answer calls get the record, never the plan. Use {} for no data.
  user_context?: unknown;
  // Proposed edits merge field by field. Later values win. Height is checked to 0.1 cm.
  expect_profile_edit?: { sex?: 'male' | 'female'; heightCm?: number };
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  // Reason to list the case without scoring it unless --include-pending is passed.
  pending?: string;
}

const LOADED_QUERIES: TestQuery[] = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'test-queries.json'), 'utf-8')
);
// expected_classification is tools/test-classifier.ts's.
const QUERY_KEYS = new Set<string>(['query', 'expected', 'category', 'source', 'notes', 'must_not_route', 'must_mention', 'must_not_mention', 'must_not_claim',
  'must_match', 'must_not_match', 'max_length_chars', 'max_words', 'answer_handles', 'surface', 'saved_chat', 'youtube_video', 'user_context',
  'expect_profile_edit', 'history', 'pending', 'expected_classification'] satisfies (keyof TestQuery | 'expected_classification')[]);
const unreadKeys = LOADED_QUERIES.flatMap(q => Object.keys(q).filter(k => !QUERY_KEYS.has(k)).map(k => `${k} on: ${q.query}`));
if (unreadKeys.length > 0) {
  console.error(`test-queries.json has keys no check reads: ${unreadKeys.join(', ')}`);
  process.exit(1);
}
const ALL_QUERIES = includePending ? LOADED_QUERIES : LOADED_QUERIES.filter(q => !q.pending);

export let filtered = fixedHandlesOnly ? [] : ALL_QUERIES.filter(q => Array.isArray(q.expected));
export let fixedHandle = answerCheckMode ? ALL_QUERIES.filter(q => !Array.isArray(q.expected) && Array.isArray(q.answer_handles)) : [];
const badFixed = fixedHandle.flatMap(q => [
  ...q.answer_handles!.filter(h => !loadBlogArticle(h)).map(h => `${h} (no file)`),
  ...loadMatchedContent(q.answer_handles!).skipped.map(h => `${h} (over the cap)`),
]);
if (badFixed.length > 0) {
  console.error(`answer_handles that would not load: ${badFixed.join(', ')}`);
  process.exit(1);
}
const unknownForbidden = filtered.flatMap(q => (q.must_not_route ?? []).filter(h => !FULL_HANDLES.has(h)));
if (unknownForbidden.length > 0) {
  console.error(`must_not_route names handles not in the index: ${unknownForbidden.join(', ')}`);
  process.exit(1);
}
export const { postures: POSTURES, videos: YOUTUBE_VIDEOS, savedChats: SAVED_CHATS } = loadSurfaces(REPO_ROOT, ALL_QUERIES);
const CONTEXT_KEYS = new Set([...Object.keys(healthInputSchema.shape), 'unitSystem', 'medications', 'screenings', 'measurementHistory']);
export const USER_CONTEXTS = new Map<TestQuery, string>();
for (const q of ALL_QUERIES.filter(q => q.user_context !== undefined)) {
  const ctx = resolveChatContext(q.user_context);
  const empty = JSON.stringify(q.user_context) === '{}';
  const unknown = Object.keys(q.user_context ?? {}).filter(k => !CONTEXT_KEYS.has(k));
  if ((ctx === EMPTY_CHAT_CONTEXT) !== empty || unknown.length > 0
    || JSON.parse(ctx.userContextJson).excludedFields) {
    console.error(`user_context does not parse${unknown.length ? ` (unknown keys: ${unknown.join(', ')})` : ''} on: ${q.query}`);
    process.exit(1);
  }
  USER_CONTEXTS.set(q, ctx.userContextJson);
}
const badHistory = ALL_QUERIES.filter(q => q.history !== undefined && !(Array.isArray(q.history) && q.history.length % 2 === 0
  && q.history.every((m, i) => m && m.role === (i % 2 === 0 ? 'user' : 'assistant') && typeof m.content === 'string' && m.content.length > 0)));
if (badHistory.length > 0) {
  console.error(`history must alternate user and assistant text, ending on the assistant, on: ${badHistory.map(q => q.query).join(', ')}`);
  process.exit(1);
}
const badProfile = ALL_QUERIES.filter(q => q.expect_profile_edit !== undefined && !(
  q.expect_profile_edit && typeof q.expect_profile_edit === 'object' && Object.keys(q.expect_profile_edit).length > 0
  && Object.entries(q.expect_profile_edit).every(([k, v]) => (k === 'sex' && (v === 'male' || v === 'female')) || (k === 'heightCm' && typeof v === 'number'))));
if (badProfile.length > 0) {
  console.error(`expect_profile_edit must name sex (male or female) and/or heightCm (a number), on: ${badProfile.map(q => q.query).join(', ')}`);
  process.exit(1);
}
const badRegex = ALL_QUERIES.flatMap(q => [...q.must_match ?? [], ...q.must_not_match ?? []].filter(r => {
  try { new RegExp(r); return false; } catch { return true; }
}));
if (badRegex.length > 0) {
  console.error(`must_match / must_not_match regexes that do not compile: ${badRegex.join(', ')}`);
  process.exit(1);
}
const categories = categoryFilter?.split(',');
const selected = (q: TestQuery) => (!categories || categories.includes(q.category)) && (!sourceFilter || q.source === sourceFilter);
filtered = filtered.filter(selected);
fixedHandle = fixedHandle.filter(selected);
const pending = LOADED_QUERIES.filter(q => !ALL_QUERIES.includes(q) && selected(q)
  && (Array.isArray(q.expected) ? !fixedHandlesOnly : answerCheckMode && Array.isArray(q.answer_handles)));
if (pending.length > 0) {
  console.log(`\x1b[33mPending (skipped; --include-pending runs them): ${pending.length}\x1b[0m`);
  for (const q of pending) console.log(`\x1b[33m  [${q.category}] "${q.query}": ${q.pending}\x1b[0m`);
}
export const suite = [...filtered, ...fixedHandle];

if (suite.length === 0 && pending.length > 0) process.exit(0);
if (suite.length === 0) {
  const desc = [categoryFilter && `category "${categoryFilter}"`, sourceFilter && `source "${sourceFilter}"`].filter(Boolean).join(' AND ');
  console.error(`No queries match ${desc}`);
  process.exit(1);
}

export function hasAnswerCheck(q: TestQuery): boolean {
  return answerCheckMode && !!(q.must_mention?.length || q.must_not_mention?.length || q.must_not_claim?.length || q.must_match?.length
    || q.must_not_match?.length || typeof q.max_length_chars === 'number' || typeof q.max_words === 'number' || q.expect_profile_edit);
}

export function answerRequest(q: TestQuery, handles: string[]) {
  const video = YOUTUBE_VIDEOS.get(q);
  const youtube = video && youtubeTurn(video, handles, q.query, q.history ?? [], FULL_INDEX);
  const matchedContent = youtube ? youtube.matchedContent : loadMatchedContent(handles).content;
  const platformContext = youtube ? youtube.platformContext : USER_CONTEXTS.get(q) ?? EMPTY_CHAT_CONTEXT.userContextJson;
  const system = buildSystemBlocks(platformContext,
    { surfaceContext: POSTURES.get(surfaceOf(q)), savedChat: SAVED_CHATS.get(q) ?? '', blogArticles: matchedContent || null });
  const messages = youtube ? youtube.messages : [...q.history ?? [], { role: 'user' as const, content: q.query }];
  return { system, messages, tools: video ? undefined : chatEditToolsFor() };
}

if (estimateOnly) {
  const answerCalls = suite.filter(hasAnswerCheck).map(q => {
    // Estimates assume routing passes and loads the expected handles.
    const { system, messages, tools } = answerRequest(q, Array.isArray(q.expected) ? q.expected : q.answer_handles!);
    const size = (cached: boolean) => system.reduce((n, b) => n + (!!b.cache_control === cached ? b.text.length : 0), 0);
    // Each tool set has its own cached prefix, including the tools.
    return { cacheKey: JSON.stringify(tools?.map(t => t.name) ?? []), cachedChars: JSON.stringify(tools ?? []).length + size(true),
      chars: size(false) + JSON.stringify(messages).length, runs: answerCheckRuns };
  });
  const routerCalls = filtered.length ? filtered.length * runs + 1 : 0;
  const cost = estimateRunCost({ routerCalls, routerPromptChars: ROUTER_PROMPT.length + ROUTER_INDEX_BLOCK.length, answerCalls, concurrency });
  const both = (k: keyof typeof cost.upper) =>
    `expected $${cost.expected[k].toFixed(2)} with prompt caching, up to $${cost.upper[k].toFixed(2)} if the cache never hits`;
  console.log(`ESTIMATE router calls=${routerCalls} ${both('router')}; answer calls=${answerCalls.length * answerCheckRuns} ${both('answer')}; total ${both('total')}. No API call made.`);
  process.exit(0);
}
