import type JSZip from 'jszip';
import { fileNameLine, inflateCapped } from '@roadmap/health-core/lab-extraction';
import { UPLOAD_LIMITS, zipMemberVerdict } from '@roadmap/health-core/upload-rules';
import type { HeldFile } from './upload-read';
import { zipReader } from './zip-reader';

// JSZip keeps the uncompressed size on `_data`, which its types leave private.
// The size may be absent. The read itself holds the limit.
export interface ZipEntry { name: string; entry: NonNullable<HeldFile['entry']>; bytes?: number }
type Listed = JSZip.JSZipObject & { _data?: { uncompressedSize?: unknown } };

export async function getZipEntries(file: File): Promise<ZipEntry[]> {
  const arrayBuffer = await file.arrayBuffer();
  const { default: JSZip } = await zipReader();
  const zip = await JSZip.loadAsync(arrayBuffer);

  const entries: ZipEntry[] = [];
  zip.forEach((relativePath, entry) => {
    // Use the same cleaned name as the connector.
    const name = fileNameLine(relativePath);
    if (entry.dir || zipMemberVerdict(name, 'web') !== 'keep') return;
    const size = (entry as Listed)._data?.uncompressedSize;
    const read = async () => {
      const data = await inflateCapped(entry, UPLOAD_LIMITS.web.fileBytes);
      return data && new Blob([data as Uint8Array<ArrayBuffer>]);
    };
    entries.push({ name, entry: { async: read }, ...(typeof size === 'number' ? { bytes: size } : null) });
  });

  // Return all eligible members so the upload can report what it leaves out after the first 200.
  return entries;
}
