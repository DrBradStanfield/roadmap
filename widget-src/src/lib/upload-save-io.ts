import type { Original, WebUploadIO } from '../storage/upload-save-store';
import type { Held } from './upload-read';

// Keep originals keyed by upload file ID. Inflate a ZIP member only when writing its original.
export function webUploadIO(held: Held): WebUploadIO {
  const original = (fileId: string): Original | null => {
    const h = held.files.get(fileId);
    const file = h?.file;
    if (file) return () => Promise.resolve(file);
    const entry = h?.entry;
    return entry ? async () => {
      const blob = await entry.async('blob');
      if (!blob) throw new Error('Over the size limit');
      return blob;
    } : null;
  };
  return {
    holds: (fileId) => original(fileId) !== null,
    original,
    // A ZIP member read as a File has no MIME type.
    mimeType: (fileId) => held.files.get(fileId)?.file?.type ?? '',
  };
}
