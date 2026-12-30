import { CHAT_EFFORT, CHAT_MAX_TOKENS, PROMPT_CACHE, modelParams, toStat } from '../packages/health-core/src/models';
import { withRoadmapRound, type ChatContentBlock } from '../packages/health-core/src/run-roadmap';
import { preferMasters } from '../app/lib/router-view';
import { scoreAnswer } from './harness-answers';
import { postMessages as postMessagesOf } from './anthropic-messages';
import { routerUserText } from './chatbot-surfaces';
import { repairHandle } from '../app/lib/chat-router.server';
import { parseRouterReply, routerParams } from '../app/lib/router-reply';
import {
  ANSWER_MODEL, FULL_INDEX, ROUTER_INDEX_BLOCK, ROUTER_MODEL, ROUTER_PROMPT, VALID_HANDLES, answerCheckRuns, answerRequest,
  answerStats, apiKey, callStats, concurrency, hasAnswerCheck, runs, suite, thinkingOff, YOUTUBE_VIDEOS, type TestQuery,
} from './test-chatbot-matching-setup';
import { SHORTEN_INSTRUCTION, shortenEvent, startReplyLength, transition } from '../app/lib/youtube-reply-length';
export let apiErrorCount = 0;

interface RouteResult {
  handles: string[];
  rateLimited: boolean;
}

// A timeout, DNS failure or reset throws instead of returning a status.
// One slow call must not end the run.
async function postMessages(body: object, timeoutMs: number): Promise<Response | string> {
  try {
    return await postMessagesOf(apiKey!, body, { timeoutMs });
  } catch (err) {
    if (err instanceof Error && err.name === 'TimeoutError') return 'timeout';
    return String((err as { cause?: { code?: string } }).cause?.code ?? err).slice(0, 100);
  }
}

export async function routeQuery(currentMessage: string, history: TestQuery['history'] = [], retryOnRateLimit = true, record = true): Promise<RouteResult> {
  const t0 = Date.now();
  const body = {
    ...routerParams(ROUTER_MODEL, thinkingOff ? 'off' : 'low'),
    system: [
      { type: 'text', text: ROUTER_PROMPT, cache_control: PROMPT_CACHE },
      { type: 'text', text: ROUTER_INDEX_BLOCK, cache_control: PROMPT_CACHE },
    ],
    messages: [{ role: 'user', content: routerUserText(currentMessage, history) }],
  };

  const res = await postMessages(body, 30_000);
  if (typeof res === 'string') {
    apiErrorCount++;
    process.stdout.write(` [api-error ${res}]`);
    return { handles: [], rateLimited: false };
  }

  // Anthropic's retry-after header gives the wait in seconds.
  if (res.status === 429 && retryOnRateLimit) {
    const retryAfter = parseInt(res.headers.get('retry-after') ?? '30', 10);
    process.stdout.write(` [429, waiting ${retryAfter}s]`);
    await new Promise(r => setTimeout(r, retryAfter * 1000));
    return routeQuery(currentMessage, history, false, record);
  }

  if (!res.ok) {
    // Errors must be visible. Silent empty results look like routing regressions.
    apiErrorCount++;
    const errBody = await res.text().catch(() => '');
    process.stdout.write(` [api-error ${res.status}: ${errBody.slice(0, 200)}]`);
    return { handles: [], rateLimited: res.status === 429 };
  }

  const data = await res.json() as { content?: Array<{ type: string; text?: string }>; usage?: Parameters<typeof toStat>[1] };
  if (record) callStats.push(toStat(Date.now() - t0, data.usage));
  const text = data.content?.find(c => c.type === 'text')?.text ?? '';

  try {
    const parsed = parseRouterReply(text) as { handles?: unknown } | null;
    if (!Array.isArray(parsed?.handles)) throw new Error('reply has no handles list');
    const handles = parsed.handles
      .filter((h): h is string => typeof h === 'string' && /^[a-z0-9-]+$/.test(h) && h.length <= 120)
      .map(h => repairHandle(h, VALID_HANDLES))
      .filter(h => VALID_HANDLES.has(h))
      .slice(0, 3);
    return { handles, rateLimited: false };
  } catch (err) {
    apiErrorCount++;
    process.stdout.write(` [parse-error: ${String((err as Error).message ?? err).slice(0, 100)}]`);
    return { handles: [], rateLimited: false };
  }
}


interface AnswerCheckResult {
  passed: boolean;
  failures: string[];
  response: string;
}

interface QueryResult {
  query: TestQuery;
  allRuns: string[][];
  intersection: string[];
  routingPassed: boolean;
  forbidden: string[];                   // must_not_route handles any run returned
  answerCheck: AnswerCheckResult | null;
  passed: boolean;
}

class AnswerApiError extends Error {
  constructor(readonly label: string, detail?: string) { super(detail ? `${label}: ${detail}` : label); }
}

async function checkAnswer(q: TestQuery, matchedHandles: string[] = []): Promise<AnswerCheckResult> {
  const { system, messages, tools } = answerRequest(q, matchedHandles);
  const body = { ...modelParams(ANSWER_MODEL, CHAT_MAX_TOKENS, CHAT_EFFORT), system, ...(tools ? { tools } : {}) };

  const send = async (fields: object) => {
    for (let retry = true; ; retry = false) {
      const t0 = Date.now();
      const res = await postMessages({ ...body, ...fields }, 60_000);
      if (typeof res === 'string') throw new AnswerApiError(res);
      if (res.status === 429 && retry) {
        const retryAfter = parseInt(res.headers.get('retry-after') ?? '30', 10);
        process.stdout.write(` [429, waiting ${retryAfter}s]`);
        await new Promise(r => setTimeout(r, retryAfter * 1000));
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new AnswerApiError(String(res.status), text.slice(0, 200).replace(/\s+/g, ' '));
      }
      const data = await res.json() as { content?: ChatContentBlock[]; stop_reason?: string; stop_details?: { category?: string } | null; usage?: Parameters<typeof toStat>[1] };
      answerStats.push(toStat(Date.now() - t0, data.usage));
      return { contentBlocks: data.content ?? [], stopReason: data.stop_reason, category: data.stop_details?.category };
    }
  };

  const turn = await withRoadmapRound(messages, send, null, undefined, undefined, false, false)
    .catch((err: unknown) => { if (err instanceof AnswerApiError) return err; throw err; });
  if (turn instanceof AnswerApiError) {
    // Count it: a majority vote could otherwise hide one timeout and exit green.
    apiErrorCount++;
    process.stdout.write(` [api-error ${turn.label}]`);
    return { passed: false, failures: [`API error ${turn.message}`], response: '' };
  }
  const scored = scoreAnswer(q, turn);
  if (!YOUTUBE_VIDEOS.has(q) || turn.final.stopReason === 'refusal') return scored;
  const first = scored.response.trim();
  let state = startReplyLength(first);
  if (state.kind !== 'shortening') return scored;
  const messagesAfter = [...messages, { role: 'assistant' as const, content: first }, { role: 'user' as const, content: SHORTEN_INSTRUCTION }];
  // A shorten call error must also fail the run.
  const second = await send({ messages: messagesAfter }).catch((err: unknown) => { if (err instanceof AnswerApiError) { apiErrorCount++; return null; } throw err; });
  const secondText = second && second.stopReason !== 'refusal' ? scoreAnswer({}, { ...turn, final: second }).response : null;
  state = transition(state, shortenEvent(secondText));
  if (state.kind === 'dropped') {
    return { passed: false, failures: [`dropped: ${state.reason} (${state.longWords} words, then ${'words' in state ? state.words : 'no reply'})`], response: secondText ?? '' };
  }
  return scoreAnswer(q, { ...turn, final: second! });
}

async function runOne(q: TestQuery): Promise<QueryResult> {
  const fixed = !Array.isArray(q.expected);
  const allRuns: string[][] = [];
  for (let i = 0; !fixed && i < runs; i++) {
    const { handles } = await routeQuery(q.query, q.history);
    allRuns.push(handles);
  }
  const intersection = fixed ? q.answer_handles! : allRuns[0].filter(h => allRuns.every(run => run.includes(h)));

  let routingPassed: boolean;
  if (fixed) {
    routingPassed = true;
  } else if (q.expected.length === 0) {
    routingPassed = allRuns.every(run => run.length === 0);
  } else {
    routingPassed = q.expected.some(e => intersection.includes(e));
  }
  const forbidden = (q.must_not_route ?? []).filter(h => allRuns.some(run => run.includes(h)));
  if (forbidden.length > 0) routingPassed = false;

  let answerCheck: AnswerCheckResult | null = null;
  if (routingPassed && hasAnswerCheck(q)) {
    const answerRuns: AnswerCheckResult[] = [];
    const answerHandles = fixed ? intersection : preferMasters(intersection, FULL_INDEX, q.query).handles;
    for (let i = 0; i < answerCheckRuns; i++) {
      answerRuns.push(await checkAnswer(q, answerHandles));
    }
    const passCount = answerRuns.filter(r => r.passed).length;
    const majority = Math.floor(answerCheckRuns / 2) + 1;
    const overallPass = passCount >= majority;
    answerCheck = {
      passed: overallPass,
      failures: overallPass
        ? []
        : answerRuns.flatMap((r, i) => r.passed ? [] : r.failures.map(f => `run ${i + 1}: ${f}`)),
      response: answerRuns[answerRuns.length - 1].response,
    };
  }

  const passed = routingPassed && (answerCheck === null || answerCheck.passed);
  return { query: q, allRuns, intersection, routingPassed, forbidden, answerCheck, passed };
}

export async function runAll(): Promise<QueryResult[]> {
  const results: QueryResult[] = [];
  const queue = [...suite];
  let completed = 0;

  async function worker() {
    while (queue.length > 0) {
      const q = queue.shift()!;
      results.push(await runOne(q));
      completed++;
      process.stdout.write(`\r  ${completed}/${suite.length} queries`);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, suite.length) }, () => worker())
  );
  process.stdout.write('\n');

  return results;
}
