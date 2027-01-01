// US-12 AC7c: a photo the browser cannot draw fails at once, not at the 30 s limit for one file.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isImage, resizeImage } from './image-resize';
import { readPages } from './upload-pipeline';

const photo = new File(['synthetic'], 'photo.jpg', { type: 'image/jpeg' });
const upload = { isPdf: () => false, isImage, resizeImage } as unknown as Parameters<typeof readPages>[0];
let loads = true;

/** A browser whose photo is 4000 x 3000 and whose canvas is `canvas`. */
function browser(canvas: Record<string, unknown>) {
  vi.stubGlobal('Image', class {
    width = 4000; height = 3000;
    onload = () => {}; onerror = () => {};
    // As in a browser, what a handler throws never reaches the code waiting for the photo.
    set src(_url: string) { queueMicrotask(() => { try { if (loads) this.onload(); else this.onerror(); } catch { /* window.onerror */ } }); }
  });
  vi.stubGlobal('document', { createElement: () => canvas });
}

beforeEach(() => {
  loads = true;
  vi.useFakeTimers();
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:synthetic');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const throws = (message: string) => () => { throw new Error(message); };
const FAULTS: Array<[string, Record<string, unknown>, string]> = [
  ['no canvas context', { getContext: () => null }, 'Failed to get canvas 2D context'],
  ['a context that throws', { getContext: throws('context') }, 'context'],
  ['a draw that throws', { getContext: () => ({ drawImage: throws('draw') }) }, 'draw'],
  ['a JPEG that throws', { getContext: () => ({ drawImage() {} }), toDataURL: throws('jpeg') }, 'jpeg'],
  ['an empty JPEG', { getContext: () => ({ drawImage() {} }), toDataURL: () => 'data:,' }, 'Failed to encode image'],
];

it.each(FAULTS)('US-12 AC7c: %s: the read fails with no time passed', async (_name, canvas, message) => {
  browser(canvas);
  const ended = vi.fn(), listed = vi.fn();
  resizeImage(photo, 2000).catch((error: Error) => ended(error.message));
  void readPages(upload, 'photo.jpg', photo).then(listed);
  await vi.advanceTimersByTimeAsync(0);
  expect(ended).toHaveBeenCalledWith(message);
  expect(listed).toHaveBeenCalledWith({ pages: [], truncated: false, failed: 'unreadable' });
  expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
});

it('US-12 AC7c: control, a photo that does not load fails by its name, and its address is released', async () => {
  loads = false;
  browser({});
  await expect(resizeImage(photo, 2000)).rejects.toThrow('Failed to load image: photo.jpg');
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic');
});

it('US-12 AC7c: control, a photo that draws is sent at the size asked for', async () => {
  const drawImage = vi.fn(), canvas = { width: 0, height: 0, getContext: () => ({ drawImage }), toDataURL: () => 'data:image/jpeg;base64,c3ludGg=' };
  browser(canvas);
  expect(await resizeImage(photo, 2000)).toBe('c3ludGg=');
  expect([canvas.width, canvas.height]).toEqual([2000, 1500]);
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2000, 1500);
  expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:synthetic');
});
