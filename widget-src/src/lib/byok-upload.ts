// Import from the defining modules. The re-exports would create a cycle
// between the entry and the lazy upload chunk.
import { EXTRACTION_MAX_TOKENS, UNIFIED_SYSTEM_PROMPT } from '@roadmap/health-core/lab-extraction-contract';
import { pagesToContentBlocks, parseExtractionJson, parseUnifiedResult, toUnifiedResult } from '@roadmap/health-core/lab-extraction-parse';
import { EXTRACTION_MODEL, extractionStopCode, modelParams } from '@roadmap/health-core/models';
import { getAnthropicKey } from './byok-chat';
import { ByokAnthropicError, callAnthropicDirectRaw, type ByokErrorCode } from './byok-anthropic';
import type { RequestFlags } from '@roadmap/health-core/upload-rules';
import { KEY_TEXT } from '@roadmap/health-core/upload-text';
import type { LabImportResult, PageContent, QuotaCheck, UploadErrorCode } from './api-types';

const NO_KEY_MESSAGE = KEY_TEXT.missing;

export async function checkLabImportQuota(): Promise<QuotaCheck> {
  if (!getAnthropicKey()) return { allowed: false, remaining: 0, reason: 'no-key', message: NO_KEY_MESSAGE };
  return { allowed: true, remaining: Number.MAX_SAFE_INTEGER };
}

const UPLOAD_ERROR_CODE: Record<ByokErrorCode, UploadErrorCode> = {
  network: 'network',
  rate_limit: 'key_rate_limit', // The key's minute limit, never our daily limit.
  unauthorized: 'key_refused',
  bad_request: 'server_error',
  empty: 'server_error',
  server_error: 'server_error',
  refused: 'refused',
  too_long: 'too_long',
};

// A 400 naming credit or billing concerns the key's account. Retrying never helps.
function uploadErrorCode(error: ByokAnthropicError): UploadErrorCode {
  return error.code === 'bad_request' && /credit|billing/i.test(error.message) ? 'no_credit' : UPLOAD_ERROR_CODE[error.code];
}

// Never log the message. A SyntaxError or ZodError can quote report text.
function errorKind(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}

// Haiku 5.5 returns 400 on a `{` prefill.
// Never resend an answer cut off at max_tokens. It will be cut off again.
async function extractDirect(apiKey: string, pages: PageContent[], signal?: AbortSignal): Promise<LabImportResult> {
  const body = {
    ...modelParams(EXTRACTION_MODEL, EXTRACTION_MAX_TOKENS),
    system: UNIFIED_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: pagesToContentBlocks(pages) }],
  };
  const send = async () => {
    const { text, stopReason } = await callAnthropicDirectRaw(apiKey, body, signal);
    if (extractionStopCode(stopReason) === 'too_long') throw new ByokAnthropicError('too_long', 'The file is too long to read in one go.');
    return text;
  };

  const responseText = await send();
  try {
    return toResult(responseText);
  } catch {
    return toResult(await send());
  }
}

function toResult(responseText: string): LabImportResult {
  // The cast relies on the review UI reading document.classification as a plain string.
  return toUnifiedResult(parseUnifiedResult(parseExtractionJson(responseText)), 'full') as LabImportResult;
}

export async function labImport(
  pages: PageContent[],
  _unitSystem: 'si' | 'conventional',
  { signal }: { signal?: AbortSignal; flags?: RequestFlags } = {},
): Promise<{ result: LabImportResult | null; remaining?: number; error?: string; errorCode?: UploadErrorCode }> {
  const apiKey = getAnthropicKey();
  if (!apiKey) return { result: null, error: NO_KEY_MESSAGE, errorCode: 'server_error' };
  try {
    return { result: await extractDirect(apiKey, pages, signal) };
  } catch (error) {
    if (error instanceof ByokAnthropicError) {
      return { result: null, error: error.message, errorCode: uploadErrorCode(error) };
    }
    console.warn('BYOK extraction error:', errorKind(error));
    return { result: null, error: 'Could not read this document. Try again.', errorCode: 'server_error' };
  }
}

// The Pages build swaps upload-api.ts for this module.
({ checkLabImportQuota, labImport }) satisfies typeof import('./upload-api');
