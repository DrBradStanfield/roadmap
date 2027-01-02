// US-12 AC42: a photo is called HEIC only when its bytes say so and the browser says it cannot decode the format.
import { afterEach, expect, it, vi } from 'vitest';
import { isImage } from './image-resize';
import { readPages } from './upload-pipeline';

const resizeImage = vi.fn(async () => { throw new Error('Failed to load image'); });
const upload = { isPdf: () => false, isImage, resizeImage } as unknown as Parameters<typeof readPages>[0];
const photo = (brand: string, name = 'IMG_0001.HEIC') => new File([`\0\0\0\x18ftyp${brand}\0\0\0\0`], name);
const decoder = (isTypeSupported: (type: string) => Promise<boolean>) => vi.stubGlobal('ImageDecoder', { isTypeSupported });
const no = async () => false, yes = async () => true;
const failed = async (file: File) => (await readPages(upload, file.name, file)).failed;

afterEach(() => { vi.unstubAllGlobals(); });

it.each<[string, File]>([
  ['an iPhone photo', photo('heic')], ['a 10-bit photo', photo('heix')], ['another writer\'s HEIF', photo('mif1\0\0\0\0mif1heic', 'scan.heif')],
  ['an iPhone photo renamed to .jpg', photo('heic', 'scan.jpg')],
])('US-12 AC42: %s in a browser that cannot decode HEIC', async (_name, file) => {
  decoder(no);
  expect(await failed(file)).toBe('heic');
});

it.each<[string, () => void, File]>([
  ['a damaged HEIC in a browser that decodes HEIC', () => decoder(yes), photo('heic')],
  ['a browser that refuses the question', () => decoder(() => Promise.reject(new TypeError('unsupported'))), photo('heic')],
  ['a browser with no such question (Safari before 27.3)', () => {}, photo('heic')],
  ['a damaged JPEG named .heic', () => decoder(no), new File(['\xFF\xD8\xFF damaged'], 'IMG_0002.HEIC')],
  ['an AVIF that shares the mif1 brand', () => decoder(no), photo('mif1\0\0\0\0mif1avifmiaf', 'scan.jpg')],
  ['a damaged JPEG', () => decoder(no), new File(['\xFF\xD8\xFF damaged'], 'scan.jpg')],
  ['an empty file', () => decoder(no), new File([], 'IMG_0003.HEIC')],
])('US-12 AC42 control: %s keeps the general words', async (_name, browser, file) => {
  browser();
  expect(await failed(file)).toBe('unreadable');
});

it('US-12 AC42 control: a HEIC the browser draws is read, and the browser is not asked', async () => {
  const ask = vi.fn(no);
  decoder(ask);
  resizeImage.mockResolvedValueOnce('c3ludGg=' as never);
  expect((await readPages(upload, 'IMG_0001.HEIC', photo('heic'))).pages).toHaveLength(1);
  expect(ask).not.toHaveBeenCalled();
});

it('US-12 AC42 control: a browser that never answers gives the place back, with the general words', async () => {
  vi.useFakeTimers();
  try {
    decoder(() => new Promise(() => {}));
    const read = failed(photo('heic'));
    await vi.advanceTimersByTimeAsync(30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await Promise.race([read, Promise.resolve('still held')])).toBe('unreadable');
  } finally { vi.useRealTimers(); }
});

it('US-12 AC42 control: a photo that runs out of time keeps the general words', async () => {
  decoder(no);
  resizeImage.mockRejectedValueOnce(new Error('timeout'));
  expect(await failed(photo('heic'))).toBe('timeout');
});
