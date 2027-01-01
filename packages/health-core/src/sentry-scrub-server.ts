import { REDACTED, SENSITIVE_EXACT_KEYS, SENSITIVE_SUBSTRINGS } from './scrub-vocabulary';
import { dropLongStrings, finalPasses, keepIds, scrubBreadcrumbData, scrubStrings, scrubText, scrubUrl } from './sentry-scrub';

type Loose = any;

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_EXACT_KEYS.has(lower) || SENSITIVE_SUBSTRINGS.some((sub) => lower.includes(sub));
}

export function scrubSensitiveData(input: unknown, maxDepth = 10, currentDepth = 0): unknown {
  if (input === null || input === undefined) return input;
  if (currentDepth >= maxDepth) return REDACTED;
  if (typeof input !== 'object') return input;
  if (Array.isArray(input)) return input.map((item) => scrubSensitiveData(item, maxDepth, currentDepth + 1));
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) {
    result[key] = isSensitiveKey(key) ? REDACTED
      : typeof value === 'object' && value !== null ? scrubSensitiveData(value, maxDepth, currentDepth + 1) : value;
  }
  return result;
}

function scrubContexts(contexts: Loose): unknown {
  const out: Loose = scrubStrings(contexts);
  // Keep SDK ids only at their trace and span paths. Scrub values elsewhere.
  keepIds(contexts?.trace, out?.trace, ['trace_id', 'span_id', 'parent_span_id']);
  const links = contexts?.trace?.links, outLinks = out?.trace?.links;
  if (Array.isArray(links) && Array.isArray(outLinks)) links.forEach((link, i) => keepIds(link, outLinks[i], ['trace_id', 'span_id']));
  return out;
}

// Each field needs finalPasses on its last scrub.
export function scrubEventText(event: Loose): void {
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
    if (typeof event.request.query_string === 'string') event.request.query_string = finalPasses(scrubText(event.request.query_string));
  }
}

// Unexpected headers can carry credentials, page queries or visitor IPs.
const KEPT_HEADERS = ['host', 'user-agent', 'content-type', 'content-length', 'accept'];
const KEPT_HEADER_ATTRIBUTES = new Set(KEPT_HEADERS.flatMap((h) =>
  ['request', 'response'].map((side) => `http.${side}.header.${h.replace(/-/g, '_')}`)));

function keepHeaders(headers: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(headers).filter(([k]) => KEPT_HEADERS.includes(k.toLowerCase())));
}

// Spans repeat request data. Sentry’s http.client_ip can expose the visitor’s IP from X-Forwarded-For.
// OTel also uses client.address, net.peer.*, network.peer.* and user.ip_address.
const CLIENT_ADDRESS_KEY = /client_ip|client\.address|(^|\.)peer\.|ip_address/i;

export function scrubSpanData(data: Loose, urlRule: (url: string) => string | undefined): Record<string, unknown> {
  if (data != null && (typeof data !== 'object' || Array.isArray(data))) return data;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries<unknown>(data ?? {})) {
    if (/query$/i.test(key) || CLIENT_ADDRESS_KEY.test(key)) continue;
    if (/^http\.(request|response)\.header\./.test(key) && !KEPT_HEADER_ATTRIBUTES.has(key)) continue;
    const isUrl = /url|target/i.test(key) && typeof value === 'string' && (value.startsWith('/') || value.includes('://'));
    const kept = isUrl ? urlRule(value) : value;
    if (kept !== undefined) out[key] = kept;
  }
  return out;
}

// Sentry names outgoing calls "METHOD <full URL>". The path can identify a document.
// Keep only the origin of the URL on both root and child spans.
function originOf(url: string | undefined): string | undefined {
  if (url === undefined) return undefined;
  try { return new URL(url).origin; } catch { return undefined; }
}

function methodAndOrigin(name: string): string {
  const [method, url] = name.split(' ');
  return [method, originOf(url)].filter(Boolean).join(' ');
}

const scrubOutgoingData = (data: Loose): unknown => scrubStrings(scrubSensitiveData(scrubSpanData(data, originOf)));

function scrubChildSpan(span: Loose): void {
  // Child span data is scrubbed here only, so finalPasses runs here.
  span.data = finalPasses(scrubOutgoingData(span.data));
  if (span.op === 'http.client' && typeof span.description === 'string') {
    span.description = methodAndOrigin(span.description);
  }
}

export function scrubServerEvent(event: Loose): Loose {
  // Incoming transaction names are route patterns under react-router-serve with queries stripped.
  const trace = event.contexts?.trace;
  const outgoing = trace?.op === 'http.client';
  if (trace?.data) trace.data = outgoing ? scrubOutgoingData(trace.data) : scrubSpanData(trace.data, scrubUrl);
  if (outgoing && typeof event.transaction === 'string') event.transaction = methodAndOrigin(event.transaction);
  for (const span of event.spans ?? []) scrubChildSpan(span);
  if (event.extra) event.extra = scrubSensitiveData(event.extra);
  if (event.contexts) event.contexts = scrubSensitiveData(event.contexts);
  if (event.request) {
    // The request body can contain health data.
    delete event.request.data;
    if (event.request.url) event.request.url = scrubUrl(event.request.url);
    delete event.request.query_string;
    delete event.request.cookies;
    // The MCP bearer token seals a live Dropbox refresh token.
    if (event.request.headers) event.request.headers = keepHeaders(event.request.headers);
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .filter((b: Loose) => b.category !== "console")
      .map((b: Loose) =>
        (b.category === "fetch" || b.category === "xhr" || b.category === "http") && b.data
          ? { ...b, data: scrubBreadcrumbData(b.data) }
          : b.category === "navigation" && typeof b.data === "object" && b.data !== null && !Array.isArray(b.data)
            ? { ...b, data: Object.fromEntries(Object.entries<unknown>(b.data).map(([k, v]) =>
              [k, /^(from|to)$/.test(k) && typeof v === "string" ? scrubUrl(v) : v])) }
            : b,
      );
  }
  // Key scrubbing misses health values in free text.
  scrubEventText(event);
  // Long strings in extra may contain pasted bodies, prompts or records.
  if (event.extra) event.extra = dropLongStrings(event.extra);
  return event;
}
