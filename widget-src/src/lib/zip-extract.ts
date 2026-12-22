import type JSZip from 'jszip';
import { fileNameLine } from '@roadmap/health-core/lab-extraction';
import { zipMemberVerdict } from '@roadmap/health-core/upload-rules';
import { zipReader } from './zip-reader';

// JSZip keeps the uncompressed size on `_data`, which its types leave private.
// The size may be absent. Check it once inflated.
export interface ZipEntry { name: string; entry: JSZip.JSZipObject; bytes?: number }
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
    entries.push({ name, entry, ...(typeof size === 'number' ? { bytes: size } : null) });
  });

  // Return all eligible members so the upload can report what it leaves out after the first 200.
  return entries;
}
