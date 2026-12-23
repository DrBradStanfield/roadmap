import { documentKey } from '@roadmap/health-core/document-rows';

export async function sha256Blob(blob: Blob): Promise<string> {
  return documentKey(await sha256Hex(await blob.arrayBuffer()));
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex;
}
