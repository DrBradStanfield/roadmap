/**
 * A text PDF's pages as the lab read sends them: one printed line per line, a TAB between columns,
 * so each row reads test name, value, unit and reference range (US-12 AC35). Pure: positioned text
 * fragments in, text out; no pdf.js, no DOM. Each client turns its own reader's output into fragments
 * (the website's PDF chunk from pdf.js's text runs).
 *
 * Per page (`layoutPdfPage`): the page is turned so most of its text reads left to right, and text in
 * any other direction (vertical margin text) is dropped. Fragments on one baseline form a line, ordered
 * by x. A gap wider than one font height is a TAB, a smaller one a space. A smaller, raised fragment is
 * a superscript and gets "^" (10^9/L). Side-by-side panels are read one after the other, split by a
 * blank line. Across pages (`dropRepeatedLines`): a line repeated word for word at the top or bottom of
 * two or more pages (a header or footer) is kept on the first page only, unless a cell of it starts
 * with a number: that may be a result, and a result is never dropped.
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
/** Lines at each end of a page searched for repeated headers and footers. */
const EDGE_LINES = 3;

/** One page's lines; a page with no text gives none. */
export function layoutPdfPage(fragments: PdfFragment[]): string[] {
  const kept = fragments
    .map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() }))
    .filter((f) => f.text && f.height > 0);
  return kept.length ? splitPanels(toLines(upright(kept))) : [];
}

/** Each page's text, its lines joined: a header or footer line repeated on several pages is kept on the first only. */
export function dropRepeatedLines(pages: string[][]): string[] {
  const repeated = repeatedLines(pages);
  return pages.map((lines, i) => (i === 0 ? lines : lines.filter((l) => !repeated.has(l))).join('\n'));
}

/** Turn the page so its dominant text direction (by characters, snapped to 90°) reads left to right; drop the rest. */
function upright(fragments: PdfFragment[]): Placed[] {
  const snap = (a: number) => (((Math.round(a / 90) * 90) % 360) + 360) % 360;
  const chars = new Map<number, number>();
  for (const f of fragments) {
    const k = snap(f.angle);
    chars.set(k, (chars.get(k) ?? 0) + f.text.length);
  }
  const dominant = [...chars].sort((p, q) => q[1] - p[1])[0][0];
  const turn = (-dominant * Math.PI) / 180;
  return fragments
    .filter((f) => Math.abs(((f.angle - dominant + 540) % 360) - 180) < 5)
    .map(({ text, x, y, width, height }) => ({
      text, width, height,
      x: x * Math.cos(turn) - y * Math.sin(turn),
      y: -(x * Math.sin(turn) + y * Math.cos(turn)),
    }));
}

/** Fragments join a line when their baseline is within half the taller font height (a superscript sits about 0.35 em up). */
function toLines(placed: Placed[]): Line[] {
  const lines: Line[] = [];
  for (const f of placed.sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(f.y - line.base) <= 0.5 * Math.max(line.h, f.height)) {
      line.items.push(f);
      if (f.height > line.h) { line.h = f.height; line.base = f.y; }
    } else lines.push({ base: f.y, h: f.height, items: [f] });
  }
  for (const l of lines) l.items.sort((a, b) => a.x - b.x);
  return lines;
}

function renderLine(line: Line): string {
  let s = '';
  let end: number | null = null;
  for (const f of line.items) {
    const superscript = f.height < 0.9 * line.h && line.base - f.y > 0.2 * line.h;
    if (end !== null) {
      const gap = f.x - end;
      if (gap > COLUMN_GAP_EM * line.h) s += '\t';
      else if (superscript) s += '^';
      else if (gap > SPACE_GAP_EM * line.h) s += ' ';
    }
    s += f.text;
    end = Math.max(end ?? -Infinity, f.x + f.width);
  }
  return s;
}

/** A test name, not a unit: starts with a letter, holds a run of 4+ letters, and no "/", "^" or "x10". */
const isWordy = (t: string) =>
  /^[A-Za-z]/.test(t) && /[A-Za-z]{4,}/.test(t) && !/[/^]|^x10|^(mmol|umol|nmol|pmol|mg|ug|ng|g|U|IU|mIU|fL|pg|mL)\b/i.test(t);
/** A gap of more than two font heights between baselines: a new block, not the next row. */
const farBelow = (upper: Line, lower: Line) => lower.base - upper.base > 2 * Math.max(upper.h, lower.h);
/** Cells in part of a line, by renderLine's own TAB rule. */
const cells = (line: Line, keep: (f: Placed) => boolean) => renderLine({ ...line, items: line.items.filter(keep) }).split('\t').length;

/**
 * Side-by-side panels, by a one-level XY-cut applied again to each part: the longest run of 4+
 * consecutive, evenly spaced lines that share an empty strip 2.5% of the width, where in most lines
 * the strip's right side starts with a test name, not a number (a results column, never cut), and
 * each side holds two or more cells (a name and its value), so a label column is never cut from its values.
 */
function splitPanels(lines: Line[]): string[] {
  if (lines.length < 4) return lines.map(renderLine);
  let minX = Infinity;
  let maxX = -Infinity;
  for (const l of lines) for (const f of l.items) { minX = Math.min(minX, f.x); maxX = Math.max(maxX, f.x + f.width); }
  // Per line, once: where its first fragment ends and its last starts, so a strip's two sides are checked in O(1).
  const ends = lines.map((l) => ({ firstEnd: Math.min(...l.items.map((f) => f.x + f.width)), lastStart: l.items[l.items.length - 1].x }));
  const width = maxX - minX;
  const step = Math.max(1, width / 400);
  let best: { i: number; j: number; b: number } | null = null;
  for (let a = minX + 0.15 * width; a < minX + 0.85 * width; a += step) {
    const b = a + 0.025 * width;
    const splits = (k: number) =>
      ends[k].lastStart >= b && ends[k].firstEnd <= a && !lines[k].items.some((f) => f.x < b && f.x + f.width > a);
    for (let i = 0; i < lines.length; i++) {
      let j = i;
      while (j < lines.length && splits(j) && (j === i || !farBelow(lines[j - 1], lines[j]))) j++;
      if (j - i >= 4 && (!best || j - i > best.j - best.i)) {
        const run = lines.slice(i, j);
        const most = (ok: (l: Line) => boolean) => run.filter(ok).length / run.length >= 0.6;
        const left = (f: Placed) => f.x + f.width <= a;
        const right = (f: Placed) => f.x >= b;
        if (most((l) => isWordy(l.items.find(right)!.text)) && most((l) => cells(l, left) >= 2 && cells(l, right) >= 2)) best = { i, j, b };
      }
      i = j;
    }
  }
  if (!best) return lines.map(renderLine);
  const { i, j, b } = best;
  const side = (keep: (f: Placed) => boolean) =>
    lines.slice(i, j).map((l) => ({ ...l, items: l.items.filter(keep) })).filter((l) => l.items.length);
  return [
    ...splitPanels(lines.slice(0, i)),
    ...splitPanels(side((f) => f.x + f.width <= b)),
    '',
    ...splitPanels(side((f) => f.x >= b)),
    ...splitPanels(lines.slice(j)),
  ];
}

/** A cell starting with a number, a comparator or a decimal point: a result, a range or a date. */
const holdsNumber = (line: string) => line.split('\t').some((cell) => /^[<>≤≥]?\s?[\d.]/.test(cell));

/** Lines found among the first or last EDGE_LINES lines of two or more pages, none holding a number cell. */
function repeatedLines(pages: string[][]): Set<string> {
  const pagesWith = new Map<string, number>();
  for (const lines of pages) {
    const edges = new Set([...lines.slice(0, EDGE_LINES), ...lines.slice(-EDGE_LINES)]);
    for (const k of edges) if (k && !holdsNumber(k)) pagesWith.set(k, (pagesWith.get(k) ?? 0) + 1);
  }
  return new Set([...pagesWith].filter(([, n]) => n >= 2).map(([k]) => k));
}
