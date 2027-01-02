import { describe, expect, it } from 'vitest';
import { OPS } from 'pdfjs-dist';
import { largestImageShare } from './pdf-image-share';

function measure(...ops: [number, ...unknown[]][]) {
  return largestImageShare({
    view: [10, 20, 110, 120],
    getOperatorList: async () => ({
      fnArray: ops.map(([op]) => op),
      argsArray: ops.map(([, ...args]) => args),
    }),
  });
}

describe('US-12: drawn raster area on the cropped page', () => {
  it('clips a stamp extending off the page', async () => {
    expect(await measure(
      [OPS.transform, 100, 0, 0, 100, 105, 20],
      [OPS.paintImageXObject, 'img', 2000, 2000],
    )).toBeCloseTo(0.05);
  });

  it('uses the parallelogram of a skewed image mask', async () => {
    expect(await measure(
      [OPS.transform, 50, 0, 50, 10, 10, 20],
      [OPS.paintImageMaskXObject],
    )).toBeCloseTo(0.05);
  });

  it('composes the form matrix and restores both scopes before the next logo', async () => {
    expect(await measure(
      [OPS.save],
      [OPS.transform, 2, 0, 0, 2, 10, 20],
      [OPS.paintFormXObjectBegin, [3, 0, 0, 3, 0, 0]],
      [OPS.transform, 10, 0, 0, -10, 0, 10],
      [OPS.paintImageXObject],
      [OPS.paintFormXObjectEnd],
      [OPS.restore],
      [OPS.transform, 40, 0, 0, 40, 10, 20],
      [OPS.paintImageXObject],
    )).toBeCloseTo(0.36);
  });

  it('counts the largest individual placement in a group', async () => {
    const map = [{ transform: [10, 0, 0, 10, 10, 20] }, { transform: [80, 0, 0, 50, 10, 20] }];
    expect(await measure([OPS.paintInlineImageXObjectGroup, {}, map])).toBeCloseTo(0.4);
    expect(await measure([OPS.paintImageMaskXObjectGroup, map])).toBeCloseTo(0.4);
  });

  it('does not add the areas of repeated logos', async () => {
    const positions = new Float32Array([10, 20, 50, 20, 90, 20]);
    expect(await measure([OPS.paintImageXObjectRepeat, 'img', 20, 20, positions])).toBeCloseTo(0.04);
    expect(await measure([OPS.paintImageMaskXObjectRepeat, {}, 20, 0, 0, 20, positions])).toBeCloseTo(0.04);
  });
});
