
import {
  asValue, EMAIL_RE, FINAL_PASSES, METRIC_THEN_VALUE_RE, REDACTED, SENSITIVE_EXACT_KEYS, SENSITIVE_SUBSTRINGS,
  SPACED_UNIT_VALUE_RE, TAKEN_UNIT_VALUE_RE, UNIT_VALUE_RE, VALUE_THEN_METRIC_RE,
} from './scrub-vocabulary';
import { asciiDigits } from './parseNumber';

export { EMAIL_SOURCE, SCRUB_METRIC_WORDS, SCRUB_UNIT_PATTERN, SCRUB_UNITS, SENSITIVE_EXACT_KEYS } from './scrub-vocabulary';

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SENSITIVE_EXACT_KEYS.has(lower)) return true;
  return SENSITIVE_SUBSTRINGS.some(sub => lower.includes(sub));
}

export function scrubSensitiveData(
  input: unknown,
  maxDepth = 10,
  currentDepth = 0,
): unknown {
  if (input === null || input === undefined) return input;
  if (currentDepth >= maxDepth) return REDACTED;
  if (typeof input !== 'object') return input;

  if (Array.isArray(input)) {
    return input.map(item => scrubSensitiveData(item, maxDepth, currentDepth + 1));
  }

  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      result[key] = REDACTED;
    } else if (typeof value === 'object' && value !== null) {
      result[key] = scrubSensitiveData(value, maxDepth, currentDepth + 1);
    } else {
      result[key] = value;
    }
  }
  return result;
}

function decodePath(path: string): string {
  try { return decodeURIComponent(path); } catch { return path; }
}

// Queries can carry clinical filenames, searches or tokens. Dropping them also hides attack payloads.
// A REST path can spell a document or a value into its segments.
export function scrubUrl(url: string): string {
  try {
    const parsed = new URL(url, 'https://placeholder.invalid');
    // A percent-encoded path hides spacing ("ldl%203.2") and filenames.
    const path = scrubText(decodePath(parsed.pathname));
    return url.startsWith('http') ? parsed.origin + path : path;
  } catch {
    return REDACTED;
  }
}

// Allowlist breadcrumb fields because the SDK or an integration can add arbitrary data.
// Keep only the origin of a URL. Paths and Drive queries can name clinical documents.
export function scrubBreadcrumbData(
  data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!data) return data;

  const kept: Record<string, unknown> = {};
  if (typeof data.method === 'string') kept.method = data.method;
  if (typeof data.url === 'string') {
    try { kept.url = new URL(data.url).origin; }
    catch { kept.url = REDACTED; }
  }
  if (typeof data.status_code === 'number' || typeof data.status_code === 'string') {
    kept.status_code = data.status_code;
  }
  return kept;
}


export function scrubText(text: string): string {
  return text
    .replace(EMAIL_RE, '[email]')
    .replace(UNIT_VALUE_RE, '[value]')
    .replace(METRIC_THEN_VALUE_RE, '$1$2[value]')
    .replace(VALUE_THEN_METRIC_RE, '[value]$2$3');
}

// The feedback guard refuses what this finds so a filed report omits those health values.
export function firstScrubbedValue(text: string): string | null {
  const unemailed = text.replace(EMAIL_RE, '[email]');
  for (const rule of [UNIT_VALUE_RE, METRIC_THEN_VALUE_RE, VALUE_THEN_METRIC_RE, SPACED_UNIT_VALUE_RE]) {
    const first = unemailed.matchAll(rule).next();
    if (!first.done) return first.value[0];
  }
  return null;
}

// Objects at the depth limit pass through unscrubbed.
export function scrubStrings(input: unknown, maxDepth = 10, currentDepth = 0): unknown {
  if (typeof input === 'string') return scrubText(input);
  if (input === null || typeof input !== 'object') return input;
  if (currentDepth >= maxDepth) return input;
  if (Array.isArray(input)) return input.map(v => scrubStrings(v, maxDepth, currentDepth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    out[k] = scrubStrings(v, maxDepth, currentDepth + 1);
  }
  return out;
}

const runPasses = (scrubbed: string): string =>
  FINAL_PASSES.reduce((text, [re, to, needs]) => (needs && !text.includes(needs) ? text : text.replace(re, to)), scrubbed);

// Run on already scrubbed strings. Never shorten text or a field could show more.
// Fold digits only after every rule has read the text as written: folding one early can end a match before a later number.
export function finalPasses(scrubbed: unknown, maxDepth = 10, currentDepth = 0): unknown {
  if (typeof scrubbed === 'string') {
    const asWritten = runPasses(scrubbed);
    const ascii = asciiDigits(asWritten);
    const read = ascii === asWritten ? asWritten : runPasses(scrubText(ascii)).padEnd(asWritten.length);
    // After both readings, so that no rule sees what this writes.
    return read.includes('[value]') ? read.replace(TAKEN_UNIT_VALUE_RE, (_, number, unit) => asValue(number) + unit) : read;
  }
  if (scrubbed === null || typeof scrubbed !== 'object' || currentDepth >= maxDepth) return scrubbed;
  if (Array.isArray(scrubbed)) return scrubbed.map(v => finalPasses(v, maxDepth, currentDepth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(scrubbed as Record<string, unknown>)) out[k] = finalPasses(v, maxDepth, currentDepth + 1);
  return out;
}

// A random SDK ID can contain a lab name and digits ("e2123").
// Restore only IDs in the exact shape the SDK takes.
const ID_SHAPE: Record<string, RegExp> = { trace_id: /^[0-9a-f]{32}$/, span_id: /^[0-9a-f]{16}$/, parent_span_id: /^[0-9a-f]{16}$/ };
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

export function keepIds(raw: unknown, out: unknown, keys: string[]): void {
  if (!isObject(raw) || !isObject(out)) return;
  for (const key of keys) {
    const id = raw[key];
    if (typeof id === 'string' && typeof out[key] === 'string' && ID_SHAPE[key].test(id)) out[key] = id;
  }
}

function scrubContexts(contexts: unknown): unknown {
  const out = scrubStrings(contexts);
  const trace = isObject(contexts) ? contexts.trace : undefined;
  const outTrace = isObject(out) ? out.trace : undefined;
  keepIds(trace, outTrace, ['trace_id', 'span_id', 'parent_span_id']);
  const links = isObject(trace) ? trace.links : undefined;
  const outLinks = isObject(outTrace) ? outTrace.links : undefined;
  if (Array.isArray(links) && Array.isArray(outLinks)) links.forEach((link, i) => keepIds(link, outLinks[i], ['trace_id', 'span_id']));
  return out;
}

export interface TextScrubbableEvent {
  message?: unknown;
  logentry?: unknown;
  exception?: { values?: Array<{ value?: unknown }> };
  extra?: unknown;
  contexts?: unknown;
  tags?: unknown;
  breadcrumbs?: Array<{ message?: unknown; data?: unknown }>;
  request?: { url?: unknown; query_string?: unknown };
}

export function scrubEventText(event: TextScrubbableEvent): void {
  if (event.message) event.message = finalPasses(scrubStrings(event.message));
  if (event.logentry) event.logentry = finalPasses(scrubStrings(event.logentry));
  for (const value of event.exception?.values ?? []) {
    if (typeof value.value === 'string') value.value = finalPasses(scrubText(value.value));
  }
  if (event.extra) event.extra = finalPasses(scrubStrings(event.extra));
  if (event.contexts) event.contexts = finalPasses(scrubContexts(event.contexts));
  if (event.tags) event.tags = finalPasses(scrubStrings(event.tags));
  for (const crumb of event.breadcrumbs ?? []) {
    if (typeof crumb.message === 'string') crumb.message = finalPasses(scrubText(crumb.message));
    if (crumb.data) crumb.data = finalPasses(scrubStrings(crumb.data));
  }
  if (event.request) {
    if (typeof event.request.url === 'string') event.request.url = finalPasses(scrubText(event.request.url));
    if (typeof event.request.query_string === 'string') {
      event.request.query_string = finalPasses(scrubText(event.request.query_string));
    }
  }
}

// A long string can contain a pasted prompt, response body or record. No rule reads it reliably.
export function dropLongStrings(input: unknown, max = 200): unknown {
  if (Array.isArray(input)) {
    return input.map(v => (typeof v === 'string' && v.length > max ? REDACTED : dropLongStrings(v, max)));
  }
  if (input === null || typeof input !== 'object') return input;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
    if (typeof v === 'string' && v.length > max) continue;
    out[k] = v !== null && typeof v === 'object' ? dropLongStrings(v, max) : v;
  }
  return out;
}
