import * as Sentry from '@sentry/react';
import { BRANCH_TAGS, CAUSE_CLASS_TAGS, ERROR_CLASS_TAGS, EXPECTED_NETWORK_ERRORS, HTTP_STATUS_TAGS, OP_TAGS } from './error-diagnostics';
import { scrubSensitiveData, scrubBreadcrumbData, scrubUrl, scrubEventText, dropLongStrings } from '@roadmap/health-core/sentry-scrub';
import { scrubSpanData } from '@roadmap/health-core/sentry-scrub-server';
import { isSelfReportBreadcrumb, selfReportIntegration, selfReportTransport } from '../../../instrument-self-report.mjs';

declare const __SENTRY_RELEASE__: string;

const SENTRY_DSN = 'https://d7664c1590ec997ebf0126ed5917fea4@o4510813459709952.ingest.us.sentry.io/4510813465280512';

let initialized = false;

type PathElement = { tagName?: unknown; id?: unknown; className?: unknown; parentNode?: unknown };

// These classes can reveal results, priorities, document types or which controls the record shows.
const VALUE_CLASS = /^(supplement-product-confirm|hr-widget-status|bt-status-|md-status-|mh-status-|mh-banner|mh-nav-dot|status-|suggestion-(info|attention|urgent)|review-doc-type--|health-record-type--|alr-group-icon--)/;

// The SDK's element path runs outermost first, up to five levels.
function elementPath(target: unknown): string | undefined {
  const parts: string[] = [];
  for (let el = target as PathElement | null; el && typeof el.tagName === 'string' && parts.length < 5;
    el = el.parentNode as PathElement | null) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'html') break;
    const classes = typeof el.className === 'string' ? el.className.split(/\s+/).filter(c => c && !VALUE_CLASS.test(c)) : [];
    parts.push(tag + (typeof el.id === 'string' && el.id ? `#${el.id}` : '') + classes.map(c => `.${c}`).join(''));
  }
  return parts.length ? parts.reverse().join(' > ') : undefined;
}

export function scrubBreadcrumb(breadcrumb: Sentry.Breadcrumb, hint?: Sentry.BreadcrumbHint): Sentry.Breadcrumb | null {
  // Drop the SDK's own report breadcrumb. Self-reports are rebuilt at the transport.
  if (isSelfReportBreadcrumb(hint)) return null;
  // Labels can quote values scrubText misses. The SDK does not escape attribute values,
  // so without the element, cut at the first attribute.
  if (breadcrumb.category === 'ui.click' || breadcrumb.category === 'ui.input') {
    const event = hint?.event as { target?: unknown } | undefined;
    // Even a structural breadcrumb could identify a guide by its section styling.
    const target = event?.target ?? event;
    // A safety card shows only for some readings and answers.
    if (typeof Element !== 'undefined' && target instanceof Element && target.closest('.hr-library, .mh-safety-cards')) return null;
    if (/\.(hr-library|mh-safety)/.test(breadcrumb.message ?? '')) return null;
    breadcrumb.message = elementPath(event?.target ?? event) ?? breadcrumb.message?.split('[')[0].trimEnd()
      .split(' > ').map(part => part.split('.').filter((c, i) => !i || !VALUE_CLASS.test(c)).join('.')).join(' > ');
    delete breadcrumb.data;
  }
  if ((breadcrumb.category === 'fetch' || breadcrumb.category === 'xhr') && breadcrumb.data) {
    // Bodies can contain health data. WebDAV and GitHub paths and Drive queries
    // can name clinical documents.
    breadcrumb.data = scrubBreadcrumbData(breadcrumb.data as Record<string, unknown>);
  }
  // On OAuth return, replaceState can leave a live authorization code in `from` or `to`.
  if (breadcrumb.category === 'navigation' && typeof breadcrumb.data === 'object' && breadcrumb.data !== null
    && !Array.isArray(breadcrumb.data)) {
    const data: Record<string, unknown> = { ...breadcrumb.data };
    for (const key of ['from', 'to']) {
      if (typeof data[key] === 'string') data[key] = scrubUrl(data[key] as string);
    }
    breadcrumb.data = data;
  }
  if (breadcrumb.category === 'console') {
    if (breadcrumb.message) breadcrumb.message = '[Filtered]';
    // Console arguments bypass field-name redaction and may quote files or results.
    // Never keep argument values.
    delete breadcrumb.data;
  }
  return breadcrumb;
}

export function scrubEvent(event: Sentry.ErrorEvent): Sentry.ErrorEvent | null {
  // Record errors can quote clinical filenames in messages, causes and fetch breadcrumbs.
  const strictArea = ['cloud-sync', 'cloud-connect', 'upload-save', 'erase', 'page-hide'].includes(String(event.tags?.area));
  // Review breadcrumbs can quote the values shown.
  const strictFeature = ['upload', 'upload_review'].find(feature => feature === event.tags?.feature);
  if (strictArea || strictFeature) {
    const { area, op, backend, branch, uploadErrorCode, cause, errorClass, httpStatus, causeClass } = event.tags!;
    event.tags = {
      ...(strictArea ? { area } : { feature: strictFeature }),
      ...((OP_TAGS as readonly string[]).includes(String(op)) ? { op } : {}),
      ...(['google-drive', 'dropbox', 'github', 'self-host', 'local', 'file', 'memory'].includes(String(backend)) ? { backend } : {}),
      ...((BRANCH_TAGS as readonly string[]).includes(String(branch)) ? { branch } : {}),
      ...(['rate_limit', 'busy', 'no_files', 'server_error', 'network', 'unknown'].includes(String(uploadErrorCode)) ? { uploadErrorCode } : {}),
      ...(['QuotaExceededError', 'SecurityError', 'TypeError', 'ReferenceError', 'other'].includes(String(cause)) ? { cause } : {}),
      ...(ERROR_CLASS_TAGS.includes(String(errorClass)) ? { errorClass } : {}),
      ...(HTTP_STATUS_TAGS.includes(String(httpStatus)) ? { httpStatus } : {}),
      ...(CAUSE_CLASS_TAGS.includes(String(causeClass)) ? { causeClass } : {}),
    };
    if (event.message) event.message = 'Health record operation failed';
    if (event.exception?.values) event.exception.values = event.exception.values.map(value => ({
      type: 'Error', value: 'Health record operation failed',
      stacktrace: value.stacktrace, mechanism: value.mechanism,
    }));
    delete event.breadcrumbs;
    delete event.request;
    delete event.extra;
    delete event.contexts;
    delete event.fingerprint;
  }
  // The SDK can recapture its own dropped-event message as a rejected plain object.
  const serializedMessage = (event.extra?.__serialized__ as { message?: unknown } | undefined)?.message;
  if (typeof serializedMessage === 'string' && serializedMessage.startsWith('An event processor returned')) {
    return null;
  }

  if (event.extra) {
    event.extra = scrubSensitiveData(event.extra) as Record<string, unknown>;
  }
  const trace = event.contexts?.trace;
  if (trace?.data) trace.data = scrubSpanData(trace.data, scrubUrl);
  if (event.contexts) {
    event.contexts = scrubSensitiveData(event.contexts) as Record<string, Record<string, unknown>>;
  }
  // allowUrls can't filter these because plain-object rejections have no stack trace.
  if (event.exception?.values?.some(v =>
    v.mechanism?.type?.endsWith('onunhandledrejection') && !v.stacktrace?.frames?.length
  )) {
    return null;
  }

  // Shopify apps wrap window.fetch. Firefox can report embedded credentials
  // for plain relative URLs in those wrappers.
  if (event.exception?.values?.some(v =>
    v.stacktrace?.frames?.some(f =>
      typeof f.filename === 'string' &&
      (f.filename.includes('upcart-bundle') || f.filename.includes('appstle-bundles-interceptor'))
    )
  )) {
    return null;
  }

  if (event.request) {
    // Request bodies can contain health data.
    delete event.request.data;
    if (event.request.url) {
      event.request.url = scrubUrl(event.request.url);
    }
    delete event.request.query_string;
    delete event.request.cookies;
    if (event.request.headers) {
      delete event.request.headers.cookie;
    }
  }
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .map(b => scrubBreadcrumb({ ...b }))
      .filter((b): b is Sentry.Breadcrumb => b !== null);
  }
  // Field-name redaction misses health values in exception messages and `extra` strings.
  scrubEventText(event);
  // No rule reliably scrubs a long pasted body, prompt or record. Keep none of it.
  if (event.extra) event.extra = dropLongStrings(event.extra) as Record<string, unknown>;
  return event;
}

// A throw must never reach the SDK's own error report. Always return null on failure.
// Log only the error type, never its message or stack.
export function failClosed<A extends unknown[], R>(hook: (...args: A) => R | null): (...args: A) => R | null {
  return (...args) => {
    try {
      return hook(...args);
    } catch (err) {
      let name = 'unknown';
      try {
        const n = err instanceof Error ? err.name : typeof err;
        if (typeof n === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(n)) name = n;
      } catch {  }
      try {
        console.error('Sentry scrub failed (' + name + '); event dropped');
      } catch {  }
      return null;
    }
  };
}

export function isLoopbackHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '127.0.0.1' || hostname === '[::1]';
}

export function initSentry() {
  if (initialized) return;
  initialized = true;

  const local = isLoopbackHost(window.location.hostname);
  Sentry.init({
    dsn: SENTRY_DSN,
    release: typeof __SENTRY_RELEASE__ !== 'undefined' ? __SENTRY_RELEASE__ : undefined,
    // A release enables sessions by default. Send errors only.
    integrations: (defaults) => [selfReportIntegration, ...defaults.filter((i) => i.name !== 'BrowserSession')],
    transport: selfReportTransport(Sentry.makeFetchTransport),
    environment: local
      ? 'development'
      : window.location.hostname === 'drbradstanfield.github.io'
        ? 'standalone' 
        : 'production',
    enabled: !local,
    normalizeDepth: 5,
    ignoreErrors: [
      ...EXPECTED_NETWORK_ERRORS,
      // iOS WebKit DOMException SYNTAX_ERR (code 12).
      /The string did not match the expected pattern/,
      // DuckDuckGo Privacy Browser injects feature registry code into pages.
      /feature named `.+` was not found/,
      // Sentry wraps Judge.me callbacks in setTimeout and attributes their errors to our bundle.
      /jdgm\./,
      // Facebook and Instagram Android WebViews can fail in the native Java bridge.
      /Java bridge method invocation error/,
      // Sentry also attributes Raty callbacks to our bundle.
      /\.raty\b/,
      // Old Safari lacks import maps for Shopify Horizon's bare @theme imports.
      // Native stacks have no URL for allowUrls to filter.
      /Module specifier, .*@theme\/.* does not start with/,
      // Old WebKit cannot parse Horizon's private class fields or methods.
      /Unexpected private name #/,
    ],
    allowUrls: [
      // Match the CDN origin and complete filename to exclude lookalike URLs.
      /^https:\/\/cdn\.shopify\.com\/extensions\/[^?#]+\/assets\/(?:health-plan-v2(?:-[\w-]+)?|health-site-chat(?:-[\w-]+)?|health-widgets)\.js(?:[?#].*)?$/,
      // Rehosted copies must not report to our project.
      /^https:\/\/drbradstanfield\.github\.io\/roadmap\/assets\/[^/?#]+\.js(?:[?#].*)?$/,
    ],
    beforeSend: failClosed(scrubEvent),
    beforeBreadcrumb: failClosed(scrubBreadcrumb),
  });
}

export { Sentry };
