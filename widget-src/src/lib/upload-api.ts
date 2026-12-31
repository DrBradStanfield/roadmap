// The server rejects requests without the Shopify app proxy signature.
// Standalone builds swap in byok-upload.ts using the user's own key. Keep exports compatible.
import { requestFlags, type RequestFlags } from '@roadmap/health-core/upload-rules';
import { INBOX_LIMIT_TEXT, uploadFailure, type ServerUploadFailure } from '@roadmap/health-core/upload-failure';
import { timeoutDeadline } from '@roadmap/health-core/transfer-deadline';
import { parseJsonResponse, PROXY_PATH } from './server-api';
import type { LabImportResult, PageContent, QuotaCheck, UploadErrorCode } from './api-types';

// Lab data is for transit only. Never store it at the extraction endpoint.
const LAB_IMPORT_V2_URL = `${PROXY_PATH}/api/lab-import-v2`;

const FAILURE_TEXT: Record<ServerUploadFailure, string | null> = {
  inbox_limit: INBOX_LIMIT_TEXT,
  server_error: null,
  rate_limit: 'Daily upload limit reached. You can upload more tomorrow.',
  busy: 'Server busy. Please try again later.',
  refused: 'Not read',
  too_long: 'Not read',
  network: 'Network error',
};

// Quota checks are optimistic on failure. The POST enforces the limit.
export async function checkLabImportQuota(): Promise<QuotaCheck> {
  const deadline = timeoutDeadline(10_000);
  try {
    const response = await fetch(LAB_IMPORT_V2_URL, { signal: deadline.signal });
    if (!response.ok) return { allowed: true, remaining: 0 };
    const data = await parseJsonResponse<{ allowed: boolean; remaining: number }>(response);
    if (data && !data.allowed) return { allowed: false, remaining: data.remaining, reason: 'quota' };
    return { allowed: true, remaining: data?.remaining ?? 0 };
  } catch {
    return { allowed: true, remaining: 0 };
  } finally {
    deadline.clear();
  }
}

// ownDates files each value on its own day. undatedPrev asks for a previous column's missing date.
// refusedRows lists refused values under "Not saved".
export async function labImport(
  pages: PageContent[],
  unitSystem: 'si' | 'conventional',
  { signal, inbox, flags = requestFlags('web') }: { signal?: AbortSignal; inbox?: true; flags?: RequestFlags } = {},
): Promise<{ result: LabImportResult | null; remaining?: number; error?: string; errorCode?: UploadErrorCode }> {
  try {
    const response = await fetch(LAB_IMPORT_V2_URL, {
      method: 'POST',
      body: JSON.stringify({ pages, unitSystem, ...flags, inbox }),
      signal,
    });
    // A rejected JSON read becomes undefined, which uploadFailure treats as a network error.
    const body = await parseJsonResponse<{ success?: boolean; data?: LabImportResult; remaining?: number; error?: string }>(response).catch(() => undefined);
    if (response.ok && body?.success && body.data) return { result: body.data, remaining: body.remaining };
    const errorCode = uploadFailure(response.status, body);
    return { result: null, error: FAILURE_TEXT[errorCode] ?? ((response.ok && body?.error) || 'Extraction failed'), errorCode };
  } catch (error) {
    // Log only the error kind. A parse error message can quote lab text.
    console.warn('Lab import error:', error instanceof Error ? error.name : typeof error);
    return { result: null, error: 'Network error', errorCode: 'network' };
  }
}
