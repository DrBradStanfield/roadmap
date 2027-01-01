// Supply fragments in content-stream order, in PDF user space (y up).
// x and y start the baseline, height is the font size and angle is in degrees.
export interface PdfFragment {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

// On the upright page y grows downward. `at` counts fragments with text in stream order.
interface Placed { text: string; x: number; y: number; width: number; height: number; at: number }
interface Line { base: number; h: number; items: [Placed, ...Placed[]] }

const COLUMN_GAP_EM = 1.0;
const MAX_LEAN_DEG = 0.3;

const snap = (angle: number) => (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
const hasText = (f: PdfFragment) => f.text.trim() !== '';

export function isCleanPage(fragments: PdfFragment[]): boolean {
  const texts = fragments.filter(hasText);
  return texts.every((f) => [f.x, f.y, f.width, f.height, f.angle].every(Number.isFinite) && f.width > 0 && f.height > 0
    && Math.abs(f.angle - Math.round(f.angle / 90) * 90) <= MAX_LEAN_DEG)
    && new Set(texts.map((f) => snap(f.angle))).size <= 1;
}

// Each line must be a contiguous run in stream order. On null, join the fragments
// with spaces in stream order.
export function layoutPdfPage(fragments: PdfFragment[]): string | null {
  if (!isCleanPage(fragments)) return null;
  const texts = fragments.filter(hasText).map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() }));
  const [first] = texts;
  if (!first) return '';
  const heights = texts.map((f) => f.height).sort((a, b) => a - b);
  const em = heights[Math.floor(heights.length / 2)];
  if (em === undefined) throw new Error('Expected a median text height');
  const lines = toLines(upright(texts, first.angle), em);
  const inStreamOrder = (l: Line) => l.items.every((f, k) => f.at === l.items[0].at + k);
  if (!lines.every(inStreamOrder)) return null;
  return lines.sort((a, b) => a.items[0].at - b.items[0].at).map((l) => renderLine(l, em)).join('\n');
}

function upright(fragments: PdfFragment[], angle: number): Placed[] {
  const turn = (-snap(angle) * Math.PI) / 180;
  return fragments.map(({ text, x, y, width, height }, at) => ({
    text, width, height, at,
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: -(x * Math.sin(turn) + y * Math.cos(turn)),
  }));
}

function toLines(placed: Placed[], em: number): Line[] {
  const lines: Line[] = [];
  for (const f of placed.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(f.y - line.base) <= 0.5 * em) {
      line.items.push(f);
      if (f.height > line.h) { line.h = f.height; line.base = f.y; }
    } else lines.push({ base: f.y, h: f.height, items: [f] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines;
}

function renderLine(line: Line, em: number): string {
  let previous = line.items[0];
  let text = previous.text;
  for (const item of line.items.slice(1)) {
    text += (item.x - (previous.x + previous.width) > COLUMN_GAP_EM * em ? '\t' : ' ') + item.text;
    previous = item;
  }
  return text;
}
