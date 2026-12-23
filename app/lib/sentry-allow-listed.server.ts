// Rebuild from an allow-list after SDK processing to exclude request headers, user and breadcrumbs.
// Use a new trace so no trace ID links the warning to the request.
import * as Sentry from '@sentry/react-router';

export function captureAllowListedWarning(
  message: string, fingerprint: string[], fields: { tags?: Record<string, string>; extra?: Record<string, number> },
): void {
  try {
    Sentry.startNewTrace(() => Sentry.withScope((scope) => {
      // A throw here must never reach the SDK's own error report.
      scope.addEventProcessor((e) => {
        try {
          return {
            event_id: e.event_id, timestamp: e.timestamp, level: e.level, message: e.message, fingerprint: e.fingerprint,
            platform: e.platform, sdk: e.sdk, environment: e.environment, contexts: { trace: e.contexts?.trace }, ...fields,
          };
        } catch (err) {
          let name = 'unknown';
          try {
            const n = err instanceof Error ? err.name : typeof err;
            if (typeof n === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(n)) name = n;
          } catch {}
          try {
            console.error('Sentry scrub failed (' + name + '); event dropped');
          } catch {}
          return null;
        }
      });
      Sentry.captureMessage(message, { level: 'warning', fingerprint });
    }));
  } catch {
    // Telemetry failure must never reach the caller.
  }
}
