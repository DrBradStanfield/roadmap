import { zipReader } from './zip-reader';
import { inflateCapped } from '@roadmap/health-core/lab-extraction';
import { cutText } from '@roadmap/health-core/cut-text';

// Cap inflated XML across all parts to stop ZIP bombs.
const MAX_XML_BYTES = 4 * 1024 * 1024;
// Limit header and footer reads even when thousands of parts are empty.
const MAX_EXTRA_PARTS = 50;
const MAX_TEXT_CHARS = 60_000;
const MAX_KEPT_CHARS = MAX_TEXT_CHARS + 1_000;

const ENTITY = /&(?:#x([0-9a-f]+)|#(\d+)|(lt|gt|amp|quot|apos));/gi;
const NAMED: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

// Decode once so `&amp;lt;` stays `&lt;`. Leave invalid code points as written.
function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name.toLowerCase()];
    const code = parseInt(hex ?? dec ?? '', hex ? 16 : 10);
    return code <= 0x10ffff && (code < 0xd800 || code > 0xdfff) ? String.fromCodePoint(code) : whole;
  });
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const MC_NS = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

function prefixFor(xml: string, uri: string, fallback: string): string {
  const root = /<[^?!][^<>]*>/.exec(xml)?.[0] ?? '';
  const bound = new RegExp(`\\sxmlns(?::([\\w.-]+))?\\s*=\\s*(["'])${uri.replace(/\./g, '\\.')}\\2`).exec(root);
  const name = bound ? bound[1] ?? '' : fallback;
  return name && `${name.replace(/\./g, '\\.')}:`;
}

/** Excludes `w:delText` and `w:instrText` so tracked deletions and field codes drop out. */
function tokens(w: string): RegExp {
  return new RegExp(`<${w}t(?:\\s[^<>]*)?>([^<]*)</${w}t>|<(/?)${w}(p|tbl|tr|tc|tab|br|cr|ptab|noBreakHyphen|sym|trPr|del|gridSpan|gridBefore|gridAfter|vMerge)(?=[\\s/>])([^<>]*)>`, 'g');
}

// Word's soft hyphen shows only at a line break.
const CHAR_TAGS: Record<string, string> = { tab: ' ', br: ' ', cr: ' ', ptab: ' ', noBreakHyphen: '-' };
/** Symbol font private-use code points. */
const SYMBOL_CHARS: Record<number, string> = {
  0xf03c: '<', 0xf03e: '>', 0xf0a3: '≤', 0xf0b3: '≥', 0xf06d: 'µ', 0xf0b1: '±',
  0xf0b4: '×', 0xf0b0: '°', 0xf0d7: '·', 0xf061: 'α', 0xf062: 'β', 0xf067: 'γ',
};
/** Word's widest table is 63 columns. */
const MAX_COLUMNS = 63;
const MAX_OPEN_ROWS = 64;

const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)(?:[\\w.-]+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return m ? m[1] ?? m[2] : undefined;
};

/** Unknown `w:sym` characters return "?" so a symbol never silently vanishes. */
function symChar(attrs: string): string {
  const char = attr(attrs, 'char') ?? '';
  const code = /^[0-9a-f]{1,6}$/i.test(char) ? parseInt(char, 16) : NaN;
  if ((code >= 0x20 && code < 0xd800) || (code > 0xf8ff && code <= 0x10ffff)) return String.fromCodePoint(code);
  if (attr(attrs, 'font')?.toLowerCase() !== 'symbol') return '?';
  if (SYMBOL_CHARS[code]) return SYMBOL_CHARS[code];
  const ascii = code - 0xf000;
  return ascii >= 0x20 && ascii <= 0x3f && !'"$\''.includes(String.fromCharCode(ascii)) ? String.fromCharCode(ascii) : '?';
}

// Keep self-closing tags and empty pairs. An empty w:del can mark a deleted row.
function dropElements(xml: string, names: string): string {
  let out = '';
  let at = 0;
  let depth = 0;
  let start = 0;
  let emptyPairClose = -1;
  const closeNext = /\s*<\/([^\s<>]+)\s*>/y;
  for (const tag of xml.matchAll(new RegExp(`<(/?)(${names})(?=[\\s/>])[^<>]*>`, 'g'))) {
    if (tag[0].endsWith('/>') || tag.index === emptyPairClose) continue;
    const end = tag.index + tag[0].length;
    closeNext.lastIndex = end;
    if (!tag[1] && closeNext.exec(xml)?.[1] === tag[2]) {
      emptyPairClose = xml.indexOf('<', end);
      continue;
    }
    if (!tag[1]) {
      if (depth++ === 0) start = tag.index;
    } else if (depth > 0 && --depth === 0) {
      out += xml.slice(at, start);
      at = tag.index + tag[0].length;
    }
  }
  return out + xml.slice(at);
}

interface Row { cells: string[]; cell: string[]; span: number; vMerge?: 'restart' | 'continue'; after: number; deleted: boolean; merges: Map<number, string>; copied: number }

function count(attrs: string): number {
  return Math.min(Number(attr(attrs, 'val') ?? 1) || 1, MAX_COLUMNS);
}

function pad(row: Row, count: number): void {
  for (let i = 0; i < count && row.cells.length < MAX_COLUMNS; i++) row.cells.push('');
}

function addPartLines(xml: string, lines: string[], kept: { chars: number }): boolean {
  const w = prefixFor(xml, W_NS, 'w');
  // Text boxes and moved text can appear twice. Skip the fallback and the old location.
  // Tracked formatting changes contain old properties that must never be reapplied.
  const source = dropElements(xml, `${prefixFor(xml, MC_NS, 'mc')}Fallback|${w}(?:del|moveFrom|trPrChange|tcPrChange|pPrChange|rPrChange|tblPrChange|sectPrChange)`);
  const rows: Row[] = [];
  // Each table keeps its own merge restart text by column, innermost last.
  const tables: Array<Map<number, string>> = [];
  let para = '';
  let depth = 0;
  let inRowProps = false;
  const emit = (text: string) => {
    if (!text) return;
    if (rows.length) rows[rows.length - 1].cell.push(text);
    else {
      lines.push(text);
      kept.chars += text.length + 1;
    }
  };
  // Count merge text copied into open rows against the cap before those rows reach kept.
  let openCopied = 0;
  const full = () => kept.chars + openCopied > MAX_KEPT_CHARS;
  const flush = () => { emit(para.replace(/\s+/g, ' ').trim()); para = ''; };
  const add = (text: string) => { if (depth) para += text; };
  const stop = () => {
    flush();
    for (const r of rows) {
      if (r.deleted) break;
      if (r.cells.some(Boolean)) lines.push(r.cells.join(' | '));
      for (const text of r.cell) lines.push(text); // no spread: a cell can exceed the call-stack argument limit
    }
    return true;
  };
  for (const [, text, close, tag, attrs] of source.matchAll(tokens(w))) {
    if (text !== undefined) { add(decodeEntities(text)); continue; }
    const row = rows[rows.length - 1];
    if (close) {
      if (tag === 'p' && depth) {
        flush();
        depth--;
      } else if (tag === 'tr') {
        rows.pop();
        if (row && rows.length && !row.deleted) rows[rows.length - 1].copied += row.copied;
        else if (row) openCopied -= row.copied;
        if (row && !row.deleted) {
          pad(row, row.after);
          if (row.cells.some(Boolean)) emit(row.cells.join(' | '));
          if (full()) return stop();
        }
      } else if (tag === 'tbl') tables.pop();
      else if (tag === 'tc' && row) {
        const col = row.cells.length;
        const own = row.cell.join(' ');
        // An empty continued cell shows its restart text. Deleted rows must leave merges alone.
        const text = row.vMerge === 'continue' && !own && !row.deleted ? row.merges.get(col) ?? '' : own;
        if (!row.deleted && row.vMerge === 'restart') row.merges.set(col, text);
        else if (!row.deleted && !row.vMerge) for (let c = col; c < col + row.span; c++) row.merges.delete(c);
        if (text !== own) {
          row.copied += text.length;
          openCopied += text.length;
        }
        row.cells.push(text);
        row.vMerge = undefined;
        // Keep merged cells aligned with the header's columns.
        pad(row, row.span - 1);
        row.cell = [];
        row.span = 1;
        if (full()) return stop();
      } else if (tag === 'trPr') inRowProps = false;
    } else if (tag in CHAR_TAGS) add(CHAR_TAGS[tag]);
    else if (tag === 'sym') add(symChar(attrs));
    else if (attrs.endsWith('/') && (tag === 'p' || tag === 'trPr')) continue;
    else if (tag === 'p') {
      // A text box can open a paragraph inside another paragraph.
      if (depth) flush();
      depth++;
    } else if (tag === 'tbl') tables.push(new Map());
    else if (tag === 'tr') {
      if (rows.length >= MAX_OPEN_ROWS) return stop();
      rows.push({ cells: [], cell: [], span: 1, after: 0, deleted: row?.deleted ?? false, merges: tables[tables.length - 1] ?? new Map(), copied: 0 });
    }
    else if (tag === 'trPr') inRowProps = true;
    else if (tag === 'gridSpan' && row) row.span = count(attrs);
    else if (tag === 'vMerge' && row) row.vMerge = attr(attrs, 'val') === 'restart' ? 'restart' : 'continue';
    else if (inRowProps && row) {
      if (tag === 'del') row.deleted = true;
      else if (tag === 'gridBefore') pad(row, count(attrs));
      else if (tag === 'gridAfter') row.after = count(attrs);
    }
  }
  return false;
}

export async function docxToText(data: ArrayBuffer, signal?: AbortSignal): Promise<{ text: string; truncated: boolean; picturesOnly: boolean }> {
  const { default: JSZip } = await zipReader();
  const zip = await JSZip.loadAsync(data);
  const body = zip.file('word/document.xml');
  if (!body) throw new Error('not a docx');
  const byName = (re: RegExp) => zip.file(re).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
  // A report date often appears in a header.
  const headers = byName(/^word\/header\d*\.xml$/).slice(0, MAX_EXTRA_PARTS);
  const footers = byName(/^word\/footer\d*\.xml$/).slice(0, MAX_EXTRA_PARTS - headers.length);
  const decoder = new TextDecoder();
  const lines: string[] = [];
  const kept = { chars: 0 };
  let budget = MAX_XML_BYTES;
  let stopped = false;
  for (const part of [...headers, body, ...footers]) {
    if (signal?.aborted) throw new Error('stopped'); // avoid throwIfAborted, absent before Safari 15.4
    const bytes = await inflateCapped(part, budget);
    if (!bytes) throw new Error('docx too large');
    budget -= bytes.byteLength;
    if ((stopped = addPartLines(decoder.decode(bytes), lines, kept))) break;
  }
  const whole = lines.join('\n');
  const text = cutText(whole, MAX_TEXT_CHARS);
  return { text, truncated: stopped || text.length < whole.length, picturesOnly: !text && zip.file(/^word\/media\//).length > 0 };
}
