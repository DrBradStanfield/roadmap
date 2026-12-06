/**
 * A text PDF page as the lab read sends it: one printed line per line, a TAB between columns, so each
 * row reads test name, value, unit and reference range (US-12 AC35). Pure: positioned text fragments
 * in, text out; no pdf.js, no DOM. Each client turns its own reader's output into fragments (the
 * website's PDF chunk from pdf.js's text runs).
 *
 * Lossless: the layout only regroups a page's fragments into lines. It never drops text and never
 * moves a value away from its row. Fragments on one baseline form a line, ordered by x; a gap wider
 * than one font height (the page's median, so one large badge changes nothing) is a TAB, a smaller
 * one a space; a raised fragment right after "10" gets "^" (10^9/L). A page it cannot lay out safely
 * (`isCleanPage`), or whose text would not hold exactly the characters it was given, gets null, and
 * the caller sends the page's text as before.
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

/** A fragment on the upright page, y growing downward. */
type Placed = Omit<PdfFragment, 'angle'>;
interface Line { base: number; h: number; items: Placed[] }

/** A gap over this many font heights is a TAB; over SPACE_GAP_EM a space; else the fragments touch. */
const COLUMN_GAP_EM = 1.0;
const SPACE_GAP_EM = 0.12;
/** Degrees a fragment may lean off the page's direction: more is a skewed (scanned, OCR'd) text layer. */
const MAX_LEAN_DEG = 0.3;

/** The nearest of 0, 90, 180 and 270 degrees. */
const snap = (angle: number) => (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
const hasText = (f: PdfFragment) => f.text.trim() !== '';

/**
 * A page the layout keeps lossless: every fragment with text reads in one direction, within
 * MAX_LEAN_DEG of a right angle, and has a width and a height. Anything else (a skewed OCR layer,
 * a portrait header above a turned table, runs with no size) could put a value on another row's line.
 */
export function isCleanPage(fragments: PdfFragment[]): boolean {
  const texts = fragments.filter(hasText);
  return texts.every((f) => Math.abs(f.angle - Math.round(f.angle / 90) * 90) <= MAX_LEAN_DEG && f.width > 0 && f.height > 0)
    && new Set(texts.map((f) => snap(f.angle))).size <= 1;
}

/** One page's text, its lines joined; null when the page is not clean (`isCleanPage`) or the text would lose or gain a character. */
export function layoutPdfPage(fragments: PdfFragment[]): string | null {
  if (!isCleanPage(fragments)) return null;
  const texts = fragments.filter(hasText).map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() }));
  if (!texts.length) return '';
  const heights = texts.map((f) => f.height).sort((a, b) => a - b);
  const em = heights[Math.floor(heights.length / 2)]; // the page's one-em measure: its median font height
  const text = toLines(upright(texts), em).map((l) => renderLine(l, em)).join('\n');
  return sameCharacters(text, fragments.map((f) => f.text).join(' ')) ? text : null;
}

/** The same characters, each as often, leaving out whitespace and the "^" the layout adds: the runtime guard on losslessness. */
const sameCharacters = (a: string, b: string) => {
  const key = (s: string) => [...s.replace(/[\s^]/g, '')].sort().join('');
  return key(a) === key(b);
};

/** Turn the page so its one text direction reads left to right. */
function upright(fragments: PdfFragment[]): Placed[] {
  const turn = (-snap(fragments[0].angle) * Math.PI) / 180;
  return fragments.map(({ text, x, y, width, height }) => ({
    text, width, height,
    x: x * Math.cos(turn) - y * Math.sin(turn),
    y: -(x * Math.sin(turn) + y * Math.cos(turn)),
  }));
}

/** Fragments join a line when their baseline is within half an em (a superscript sits about 0.35 em up). */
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

/** A TAB for a column gap; "^" for a smaller, raised fragment right after "10"; a space for any other raised or lowered one or a word gap. */
function renderLine(line: Line, em: number): string {
  let s = '';
  let end: number | null = null;
  for (const f of line.items) {
    const shifted = f.height < 0.9 * line.h && Math.abs(line.base - f.y) > 0.2 * line.h;
    if (end !== null) {
      const gap = f.x - end;
      if (gap > COLUMN_GAP_EM * em) s += '\t';
      else if (shifted) s += f.y < line.base && s.endsWith('10') ? '^' : ' ';
      else if (gap > SPACE_GAP_EM * em) s += ' ';
    }
    s += f.text;
    end = Math.max(end ?? -Infinity, f.x + f.width);
  }
  return s;
}
