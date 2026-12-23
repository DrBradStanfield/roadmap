/// <reference lib="es2022.intl" />
import type { LibraryBlock } from './types';

const ABBREVIATION = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|al|Dr|Mr|Mrs|Ms)\.$/i;
const END = /[.!?]["'”’)\]]*\s+(?=["'“‘([]?[A-Z0-9])/g;

// Keep the space after each sentence so they join back to text exactly.
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (const match of text.matchAll(END)) {
    const stop = match.index + 1;
    if (ABBREVIATION.test(text.slice(start, stop))) continue;
    const end = match.index + match[0].length;
    out.push(text.slice(start, end));
    start = end;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}

// Run length in UTF-16 units.
export const RUN = 160;

export function runs(text: string): string[] {
  if (text.length <= 2 * RUN) return [text];
  const out: string[] = [];
  let current = '';
  let left = text.length;
  for (const sentence of sentences(text)) {
    current += sentence;
    left -= sentence.length;
    if (current.length >= RUN && left >= RUN / 2) {
      out.push(current);
      current = '';
    }
  }
  if (current) out.push(current);
  return out;
}

export interface ReadingItem {
  /** The label, its colon included ("Stage 1:"). The separator space stays in whole. */
  readonly label?: string;
  readonly text: string;
  readonly whole: string;
}

// A client that meets an unknown kind draws the page's plain blocks.
export type ReadingPiece =
  // Runs must join back to the paragraph exactly.
  | { readonly kind: 'prose'; readonly runs: readonly string[] }
  // tiesFigure means one figure segment per step.
  | { readonly kind: 'list'; readonly lead?: string; readonly ordered: boolean; readonly items: readonly ReadingItem[];
      readonly layout: 'steps' | 'rows' | 'bullets'; readonly labelColumn?: boolean; readonly tiesFigure?: boolean }
  | Extract<LibraryBlock, { kind: 'paragraph' | 'view' | 'note' }>;

/** A label is at most this long, in UTF-16 units. */
export const LABEL_MAX = 40;
// Count displayed characters like Swift String.count, including the colon.
export const LABEL_COLUMN_MAX = 12;
const characters = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter() : undefined;

const holdsAnotherLabel = (text: string) => {
  const stop = text.indexOf('. ');
  return stop >= 0 && text.indexOf(': ', stop) >= 0;
};

export function labelled(item: string): Required<ReadingItem> | undefined {
  const colon = item.indexOf(':');
  if (colon < 1) return undefined;
  const label = item.slice(0, colon + 1);
  const text = item.slice(colon + 1);
  if (label.length > LABEL_MAX || label.includes('. ') || !text.startsWith(' ') || text.length < 2 || holdsAnotherLabel(text)) return undefined;
  return { label, text: text.slice(1), whole: item };
}

const LEAD_MAX = 80;
const isLead = (block: LibraryBlock | undefined): block is { kind: 'paragraph'; text: string } =>
  block?.kind === 'paragraph' && block.text.endsWith(':') && block.text.length <= LEAD_MAX;

function listPiece(lead: string | undefined, block: { kind: 'bullets' | 'steps'; items: readonly string[] }): ReadingPiece {
  const rows = block.kind === 'bullets' && block.items.length > 1 ? block.items.map(labelled) : [];
  const list = { kind: 'list', ...(lead === undefined ? {} : { lead }), ordered: block.kind === 'steps' } as const;
  if (rows.length && rows.every(item => item !== undefined)) {
    const labelColumn = rows.every(({ label }) => [...(characters?.segment(label) ?? label)].length <= LABEL_COLUMN_MAX);
    return { ...list, layout: 'rows', labelColumn, items: rows };
  }
  return { ...list, layout: block.kind, items: block.items.map(text => ({ text, whole: text })) };
}

export function pieces(blocks: readonly LibraryBlock[]): ReadingPiece[] {
  const out: ReadingPiece[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const next = blocks[i + 1];
    if (isLead(block) && (next?.kind === 'bullets' || next?.kind === 'steps')) {
      out.push(listPiece(block.text, next));
      i++;
    } else if (block.kind === 'bullets' || block.kind === 'steps') {
      out.push(listPiece(undefined, block));
    } else {
      const split = block.kind === 'paragraph' ? runs(block.text) : [];
      out.push(split.length > 1 ? { kind: 'prose', runs: split } : block);
    }
  }
  return out;
}

export function pieceBlocks(piece: ReadingPiece): LibraryBlock[] {
  switch (piece.kind) {
    case 'prose': return [{ kind: 'paragraph', text: piece.runs.join('') }];
    case 'paragraph': case 'view': case 'note': return [piece];
    case 'list': {
      const items = piece.items.map((item) => item.whole);
      const list: LibraryBlock = piece.ordered ? { kind: 'steps', items } : { kind: 'bullets', items };
      return piece.lead === undefined ? [list] : [{ kind: 'paragraph', text: piece.lead }, list];
    }
  }
}
