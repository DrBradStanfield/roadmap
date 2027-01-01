import { cutText } from './chat-history';
import { dayOf } from './merge';
import { foldLpa } from './lab-catalog';
import { MAX_NAME_LENGTH } from './lab-extraction';
import { asciiDigits } from './parseNumber';
import { oneLine, printable, REPO_PUBLIC } from './plan';
import { UNIT_DEFS } from './units';
import { type McpRefusalReason } from './product-events';
import { feedbackVocabulary } from './scrub-vocabulary';
import { EMAIL_SOURCE, firstScrubbedValue } from './sentry-scrub';
import * as z from './zod-classic';
import {
  FEEDBACK_REPO,
  MAX_FEEDBACK_URL_LENGTH,
  reportFeedbackInput,
  SERVER_VERSION,
  TOOL_LAYER_VERSION,
  type ToolOutcome,
} from './mcp-tool-contract';

const { unitPattern, words: metricWords, phrases, tokenize } = feedbackVocabulary(UNIT_DEFS, foldLpa);

const VALUE_WITH_UNIT = new RegExp(`(?<!\\d)\\d+(?:[.,]\\d+)?\\s*(?:${unitPattern})(?![A-Za-z0-9])`, 'i');

const TRAILING_NUMBER = /^[.,]?(\d+(?:[.,]\d+)?)$/;
const LONGEST_NAME = Math.max(...[...metricWords].map((name) => name.length));

function splitTrailingNumber(word: string): string[] {
  // Only a-z, digits, comma or dot may reach this scan. It treats anything from "a" up as a letter.
  let end = word.length;
  while (end > 0 && word.charAt(end - 1) < 'a') end--;
  const number = end > 0 && TRAILING_NUMBER.exec(word.slice(end));
  if (!number || !number[1] || metricWords.has(word)) return [word];
  for (let cut = LONGEST_NAME; cut > end; cut--) {
    const value = metricWords.has(word.slice(0, cut)) && TRAILING_NUMBER.exec(word.slice(cut));
    if (value && value[1]) return [word.slice(0, cut), value[1]];
  }
  return [word.slice(0, end), number[1]];
}

function feedbackWords(text: string): string[] {
  return tokenize(text).flatMap(splitTrailingNumber);
}
const BARE_NUMBER = /^\d+(?:[.,]\d+)?$/;
/** Word distance from a metric name within which a bare number is rejected. */
const METRIC_DISTANCE = 3;

function valueNearMetric(text: string): string | null {
  const words = feedbackWords(text);
  const names: Array<[number, number]> = [];
  for (const [i, word] of words.entries()) {
    if (metricWords.has(word)) names.push([i, i]);
    for (const phrase of phrases) {
      if (phrase.every((w, k) => words[i + k] === w)) names.push([i, i + phrase.length - 1]);
    }
  }
  // Digits inside a longer name belong to it. The 1 in IGF-1 must never count as a value.
  const longest = names.filter(([first, last]) =>
    !names.some(([f, l]) => f <= first && l >= last && l - f > last - first));
  for (const [i, word] of words.entries()) {
    if (!BARE_NUMBER.test(word)) continue;
    for (const [first, last] of longest) {
      const inside = i >= first && i <= last;
      if (!inside && i >= first - METRIC_DISTANCE && i <= last + METRIC_DISTANCE) return `${words.slice(first, last + 1).join(' ')} ${word}`;
    }
  }
  return null;
}

// Keep overlapping pairs so "30 over 118 over 76" cannot hide a blood pressure.
const NUMBER_OVER_NUMBER = /\b(\d{2,3})\s+over\s+(?=(\d{2,3})\b)/gi;

function pressureOver(text: string): string | null {
  for (const [said, upper, lower] of text.matchAll(NUMBER_OVER_NUMBER)) {
    const [high, low] = [Number(upper), Number(lower)];
    if (high >= 70 && high <= 250 && low >= 40 && low <= 150 && high - low >= 20) return said + lower;
  }
  return null;
}

// Keep .test() stateless across reports. Never add the g flag.
const EMAIL = new RegExp(EMAIL_SOURCE);
// A query string may carry a token or an id.
const URL_WITH_QUERY = /https?:\/\/\S{0,2048}\?\S/i;
// Lab downloads often include patient names. Public issues must never carry file names.
const FILENAME = /\S\.(?:pdf|jpe?g|png|heic|zip|csv|txt|docx?)\b/i;

const TIMESTAMP = /\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?/g;
const DIGIT_RUN = /\+?\d[\d\s().-]{5,}\d/g;

function phoneShaped(text: string): boolean {
  for (const [run] of text.replace(TIMESTAMP, ' ').matchAll(DIGIT_RUN)) {
    const digits = run.replace(/\D/g, '').length;
    if (digits >= 7 && digits <= 15) return true;
  }
  return false;
}

// Issues can become public without review. The tool description must tell the model what to omit.
// This guard checks for likely values and identifiers. It cannot screen for diagnoses.
function unsafeAsRead(text: string): { reason: McpRefusalReason; text: string } | null {
  const value = VALUE_WITH_UNIT.exec(text)?.[0] ?? valueNearMetric(text) ?? firstScrubbedValue(text) ?? pressureOver(text);
  if (value) {
    return {
      reason: 'health-value',
      text: `“${value}” reads as a health value, so nothing was prepared. A report leaves the user’s machine when ` +
        'they submit it: say which tool or screen was wrong and what you expected, not what the record holds. ' +
        'If the number is no record value (a report like “line-height 1.5” holds none), drop the number, or say it ' +
        'without the name or unit beside it.',
    };
  }
  if (EMAIL.test(text) || phoneShaped(text) || URL_WITH_QUERY.test(text) || FILENAME.test(text)) {
    return {
      reason: 'contact',
      text: 'That report carries contact details — an email address, a phone number, a file name, or a link with a query ' +
        'string that may carry a token — so nothing was prepared. The issue is public and permanent: describe the ' +
        'behaviour, not the person.',
    };
  }
  return null;
}

const FULL_WIDTH = /[\uFF01-\uFF5E\u3000]/g;

function foldFullWidth(text: string): string {
  return text.replace(FULL_WIDTH, (c) => (c === '\u3000' ? ' ' : String.fromCharCode(c.charCodeAt(0) - 0xfee0)));
}

// Check the original first to preserve refusal wording. Fold full-width and Arabic or Persian digits for screening only.
function unsafeFeedback(text: string): { reason: McpRefusalReason; text: string } | null {
  const folded = asciiDigits(foldFullWidth(text));
  return unsafeAsRead(text) ?? (folded === text ? null : unsafeAsRead(folded));
}

export interface FeedbackIssue {
  title: string;
  body: string;
  labels: string[];
}

/** Implementations must return { ok: false, refusal } instead of throwing. */
export type FeedbackFiler = (issue: FeedbackIssue) => Promise<
  { ok: true; url: string; number: number } | { ok: false; refusal: string }
>;

const FEEDBACK_TITLE_PREFIX = '[connector] ';

// Fence untrusted prose so GitHub renders it literally, preventing Markdown injection and @mentions.
// The fence must be longer than every run of backticks in the detail.
function fenced(text: string): string {
  let longest = 0;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}\n${text}\n${fence}`;
}

// The relay inserts titles raw into Markdown. Cross-references post events and mentions ping strangers.
// Break phishing links too. Escape only untrusted text after any cut, never FEEDBACK_TITLE_PREFIX.
function titleSafe(text: string): string {
  return text.replace(/[@#[\]()*`<>!|~\\]/g, '$&\u200b').replace(/:(?=\/\/)/g, ':\u200b');
}

// Fold only for the proposal receipt. File the confirm call’s own prepared text.
// When filing, cut the title before folding so the shown title and the whole title both confirm.
export function canonicalFeedback(request: Record<string, unknown>, canFile = false): Record<string, unknown> {
  // Runs before schema validation, so non-string fields pass through without throwing.
  const fold = (text: unknown) => (typeof text === 'string' ? printable(text).replace(/\s+/g, ' ').trim().toLowerCase() : text);
  const title = canFile && typeof request.title === 'string' ? filedTitleOf(request.title) : request.title;
  return { kind: request.kind, title: fold(title), detail: fold(request.detail) };
}

function filedTitleOf(title: string): string {
  return cutText(oneLine(title).trim(), MAX_NAME_LENGTH - FEEDBACK_TITLE_PREFIX.length);
}

function prepareFeedback(
  request: z.infer<typeof reportFeedbackInput>,
  now: string,
): { ok: false; reason: McpRefusalReason; text: string } | { ok: true; title: string; filedTitle: string; detail: string; issue: FeedbackIssue } {
  const title = oneLine(request.title).trim();
  const detail = printable(request.detail).trim();
  // Also check the truncated title: cutting can turn harmless text ("140 mgx") into a health value ("140 mg").
  const filedTitle = filedTitleOf(request.title);
  const unsafe = unsafeFeedback(`${title}\n${detail}`) ?? unsafeFeedback(filedTitle);
  if (unsafe) return { ok: false, ...unsafe };
  const stamp = `Health by Dr Brad connector, server ${SERVER_VERSION}, tool layer v${TOOL_LAYER_VERSION}, ${dayOf(now)}`;
  return {
    ok: true,
    title,
    filedTitle,
    detail,
    issue: {
      title: FEEDBACK_TITLE_PREFIX + titleSafe(filedTitle),
      body: `${fenced(detail)}\n\n---\nkind: ${request.kind}\n${stamp}\n` +
        'Filed by the user’s AI assistant through the Health by Dr Brad connector; no health values are included by policy.',
      labels: ['from-connector', request.kind === 'bug' ? 'bug' : 'enhancement'],
    },
  };
}

// Use only when GitHub provably filed nothing. Ambiguous failures must warn it may already be posted.
export const FEEDBACK_UNAVAILABLE = 'Feedback could not be filed right now. Nothing was posted. Try again later.';

export const FEEDBACK_HIDDEN = 'This server cannot file reports while the project\'s GitHub is not public. Nothing was posted.';

// Hidden issues become public, so the same privacy rules apply.
export const HIDDEN_ISSUE = 'an issue on the project’s GitHub, which is temporarily not public and becomes public when it is';

export function reportFeedback(request: z.infer<typeof reportFeedbackInput>, now: string, dryRun = false, canFile = false): ToolOutcome {
  const prepared = prepareFeedback(request, now);
  if (!prepared.ok) return { status: 'rejected', reason: prepared.reason, text: prepared.text };
  // GitHub's new-issue URL 404s while the repo is hidden, so only surfaces that can file may propose.
  if (!REPO_PUBLIC && !(dryRun && canFile)) return { status: 'rejected', text: FEEDBACK_HIDDEN };

  const body = `${prepared.detail}\n\n---\nReported via health-roadmap MCP ${SERVER_VERSION}, tool layer v${TOOL_LAYER_VERSION}, ${dayOf(now)}`;
  const url = `https://github.com/${FEEDBACK_REPO}/issues/new?labels=from-connector,${request.kind}`
    + `&title=${encodeURIComponent(titleSafe(prepared.title))}&body=${encodeURIComponent(body)}`;
  if (url.length > MAX_FEEDBACK_URL_LENGTH) {
    return {
      status: 'rejected',
      text: 'That report is too long to carry in a URL — GitHub would drop the end of it without saying so. ' +
        'Shorten the detail and call again.',
    };
  }
  const shown = dryRun && canFile ? prepared.filedTitle : prepared.title;
  const text = dryRun
    // Show the full detail in the proposal so the user can review it before it becomes public.
    ? (REPO_PUBLIC
      ? `Would file a PUBLIC GitHub issue (${request.kind}): “${shown}”.`
      : `Would file “${shown}” (${request.kind}) as ${HIDDEN_ISSUE}.`) +
      `\n\n${prepared.detail}\n\nThat detail is filed as written. Read it to the user before they confirm.`
    : `${url}\n\nShow the user this link. Ask them to read the title and body first — they must contain no ` +
      'health values, no names and no file paths — and to submit it themselves; it needs a GitHub account. ' +
      'Nothing has been sent anywhere.';
  // Keep the proposal URL empty. Submitting a link as well could file a duplicate under the user’s account.
  return { status: 'ok', text, data: { filed: false, url: dryRun ? '' : url, kind: request.kind, title: shown } };
}

// Never hand the filer text that has not passed the privacy guard.
export async function fileFeedback(
  request: z.infer<typeof reportFeedbackInput>,
  now: string,
  filer: FeedbackFiler,
): Promise<ToolOutcome> {
  const prepared = prepareFeedback(request, now);
  if (!prepared.ok) return { status: 'rejected', reason: prepared.reason, text: prepared.text };

  const result = await filer(prepared.issue);
  if (!result.ok) return { status: 'rejected', text: result.refusal };
  return {
    status: 'ok',
    text: REPO_PUBLIC
      ? `Filed as ${result.url}. Tell the user their report is in — it is a public issue on the project’s ` +
        'GitHub, carrying their description and nothing about them or their health record.'
      : `Filed as issue #${result.number}. Tell the user their report is in, carrying their description and nothing ` +
        'about them or their health record. The project’s GitHub is temporarily not public, so the link will not open for them yet.',
    // Leave the URL empty while GitHub returns 404 for the hidden issue. Keep the issue number.
    data: { filed: true, url: REPO_PUBLIC ? result.url : '', number: result.number, kind: request.kind, title: prepared.filedTitle },
  };
}
