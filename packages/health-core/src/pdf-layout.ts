/**
 * A text PDF page as the lab read sends it: one printed line per line, a TAB between columns, so each
 * row reads test name, value, unit and reference range (US-12 AC35). Pure: positioned text fragments
 * in, text out; no pdf.js, no DOM. Each client turns its own reader's output into fragments, in the
 * page's content-stream order (the website's PDF chunk from pdf.js's text runs).
 *
 * The rule, which makes the result provable: the text is today's text (the fragments joined by
 * spaces, in stream order) with some of those spaces turned into line breaks or TABs, and nothing
 * else. Every output line must be a run of fragments that sit next to each other in the stream, in
 * stream order, and the lines come out in stream order; if any line is not such a run, or the page is
 * not clean (`isCleanPage`), the page gets null and the caller sends today's text. Fragments on one
 * baseline (within half the page's median font height) form a line, ordered by x; a gap wider than
 * one median font height is a TAB, any other gap a space. Whitespace inside a fragment collapses to
 * one space, and blank fragments carry no text.
 */

/** A text fragment in PDF user space (y up): `x`, `y` its baseline's start, `height` its font size, `angle` its direction in degrees. */
export interface PdfFragment {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
}

/** A fragment on the upright page, y growing downward; `at` is its place among the page's fragments with text, in stream order. */
interface Placed { text: string; x: number; y: number; width: number; height: number; at: number }
interface Line { base: number; h: number; items: Placed[] }

/** A gap over this many font heights is a TAB; any other gap is a space. */
const COLUMN_GAP_EM = 1.0;
/** Degrees a fragment may lean off the page's direction: more is a skewed (scanned, OCR'd) text layer. */
const MAX_LEAN_DEG = 0.3;

/** The nearest of 0, 90, 180 and 270 degrees. */
const snap = (angle: number) => (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
const hasText = (f: PdfFragment) => f.text.trim() !== '';

/**
 * A page the layout can read: every fragment with text has finite numbers, a width and a height,
 * leans no more than MAX_LEAN_DEG off a right angle, and reads in the same direction as the rest.
 */
export function isCleanPage(fragments: PdfFragment[]): boolean {
  const texts = fragments.filter(hasText);
  return texts.every((f) => [f.x, f.y, f.width, f.height, f.angle].every(Number.isFinite) && f.width > 0 && f.height > 0
    && Math.abs(f.angle - Math.round(f.angle / 90) * 90) <= MAX_LEAN_DEG)
    && new Set(texts.map((f) => snap(f.angle))).size <= 1;
}

/** One page's text, its lines joined in stream order; null when the page is not clean or a line is not a stream-order run of fragments. */
export function layoutPdfPage(fragments: PdfFragment[]): string | null {
  if (!isCleanPage(fragments)) return null;
  const texts = fragments.filter(hasText).map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() }));
  if (!texts.length) return '';
  const heights = texts.map((f) => f.height).sort((a, b) => a - b);
  const em = heights[Math.floor(heights.length / 2)]; // the page's one-em measure: its median font height
  const lines = toLines(upright(texts), em);
  const inStreamOrder = (l: Line) => l.items.every((f, k) => k === 0 || f.at === l.items[k - 1].at + 1);
  if (!lines.every(inStreamOrder)) return null; // toLines places every fragment once, so the lines hold the whole stream
  return lines.sort((a, b) => a.items[0].at - b.items[0].at).map((l) => renderLine(l, em)).join('\n');
}

/** Turn the page so its one text direction reads left to right. */
function upright(fragments: PdfFragment[]): Placed[] {
  const turn = (-snap(fragments[0].angle) * Math.PI) / 180;
  return fragments.map(({ text, x, y, width, height }, at) => ({
    text, width, height, at,
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: -(x * Math.sin(turn) + y * Math.cos(turn)),
  }));
}

/** Fragments join a line when their baseline is within half an em of the line's tallest fragment's. */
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

/** The line's fragments, a TAB across a column gap and a space between any others, as today's text has. */
function renderLine(line: Line, em: number): string {
  return line.items.map((f, k) => (k === 0 ? '' : f.x - (line.items[k - 1].x + line.items[k - 1].width) > COLUMN_GAP_EM * em ? '\t' : ' ') + f.text).join('');
}
