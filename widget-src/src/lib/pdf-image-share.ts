import { OPS, Util, type PDFPageProxy } from 'pdfjs-dist';

type Point = [number, number];
type Matrix = number[];
const identity = [1, 0, 0, 1, 0, 0];

// Intersect the transformed image with one edge of the page's crop box.
function clip(points: Point[], axis: 0 | 1, edge: number, lower: boolean): Point[] {
  const kept: Point[] = [];
  let prev = points[points.length - 1];
  for (const point of points) {
    const inside = lower ? point[axis] >= edge : point[axis] <= edge;
    if (inside !== (lower ? prev[axis] >= edge : prev[axis] <= edge)) {
      const t = (edge - prev[axis]) / (point[axis] - prev[axis]);
      kept.push([prev[0] + t * (point[0] - prev[0]), prev[1] + t * (point[1] - prev[1])]);
    }
    if (inside) kept.push(point);
    prev = point;
  }
  return kept;
}

// PDF images fill a unit square regardless of the bitmap's pixel dimensions.
function drawnArea([a, b, c, d, x, y]: Matrix, [left, bottom, right, top]: number[]): number {
  let corners: Point[] = [[x, y], [x + a, y + b], [x + a + c, y + b + d], [x + c, y + d]];
  corners = clip(clip(corners, 0, left, true), 0, right, false);
  corners = clip(clip(corners, 1, bottom, true), 1, top, false);
  let twiceArea = 0;
  for (let i = 0; i < corners.length; i++) {
    const [u, v] = corners[i];
    const [s, t] = corners[(i + 1) % corners.length];
    twiceArea += u * t - v * s;
  }
  return Math.abs(twiceArea) / 2;
}

function repeatedArea(matrix: Matrix, view: number[], linear: number[], positions: Float32Array): number {
  let largest = 0;
  for (let i = 0; i < positions.length; i += 2) {
    const placement = [...linear, positions[i], positions[i + 1]];
    largest = Math.max(largest, drawnArea(Util.transform(matrix, placement), view));
  }
  return largest;
}

export async function largestImageShare(page: Pick<PDFPageProxy, 'view' | 'getOperatorList'>): Promise<number> {
  const { fnArray, argsArray } = await page.getOperatorList();
  const view = page.view;
  const area = (view[2] - view[0]) * (view[3] - view[1]);
  const stack: Matrix[] = [];
  let matrix = identity;
  let largest = 0;
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    const args = argsArray[i];
    switch (op) {
      case OPS.save:
      case OPS.beginGroup:
        stack.push(matrix);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push(matrix);
        if (args[0]) matrix = Util.transform(matrix, args[0]);
        break;
      case OPS.beginAnnotation:
        stack.push(matrix);
        matrix = Util.transform(args[2], args[3]);
        break;
      case OPS.restore:
      case OPS.endGroup:
      case OPS.paintFormXObjectEnd:
      case OPS.endAnnotation:
        matrix = stack.pop() ?? identity;
        break;
      case OPS.transform:
        matrix = Util.transform(matrix, args);
        break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
      case OPS.paintImageMaskXObject:
        largest = Math.max(largest, drawnArea(matrix, view));
        break;
      case OPS.paintInlineImageXObjectGroup:
      case OPS.paintImageMaskXObjectGroup:
        for (const image of args[op === OPS.paintInlineImageXObjectGroup ? 1 : 0]) {
          largest = Math.max(largest, drawnArea(Util.transform(matrix, image.transform), view));
        }
        break;
      case OPS.paintImageXObjectRepeat:
        largest = Math.max(largest, repeatedArea(matrix, view, [args[1], 0, 0, args[2]], args[3]));
        break;
      case OPS.paintImageMaskXObjectRepeat:
        largest = Math.max(largest, repeatedArea(matrix, view, args.slice(1, 5), args[5]));
        break;
    }
  }
  return area > 0 ? largest / area : 0;
}
