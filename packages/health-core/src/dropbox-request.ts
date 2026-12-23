import { StorageError, fetchOrFail } from './adapter';

export const DOWNLOAD_URL = 'https://content.dropboxapi.com/2/files/download';
export const LIST_URL = 'https://api.dropboxapi.com/2/files/list_folder';
export const LIST_CONTINUE_URL = 'https://api.dropboxapi.com/2/files/list_folder/continue';
export const PROVIDER = 'Dropbox';

export const request = (url: string | URL, init?: Parameters<typeof fetchOrFail>[2]): Promise<Response> => fetchOrFail(PROVIDER, url, init);

export function parseApiResult(res: Response): Record<string, unknown> | null {
  const header = res.headers.get('dropbox-api-result');
  if (!header) return null;
  try {
    return JSON.parse(header) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Fetch rejects header characters outside ISO-8859-1. Dropbox requires non-ASCII as \uXXXX.
export function dropboxApiArg(arg: object): string {
  return JSON.stringify(arg).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export function errorSummary(text: string): string | null {
  try {
    const summary = (JSON.parse(text) as { error_summary?: unknown }).error_summary;
    return typeof summary === 'string' ? summary : null;
  } catch {
    return null;
  }
}

// Only a not_found summary means absence on 409. Other errors must never count as a successful delete.
// Read once because the iOS engine's Response has no clone().
export async function expectNotFound(res: Response, what: string): Promise<void> {
  const summary = errorSummary(await res.text());
  if (summary !== null && /^path(_lookup)?\/not_found\b/.test(summary)) return;
  throw new StorageError(`${PROVIDER} ${what} failed (409): ${summary ?? 'unreadable reply'}`, undefined, undefined, 409, undefined, 'refused');
}
