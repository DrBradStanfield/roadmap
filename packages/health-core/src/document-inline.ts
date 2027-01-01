/**
 * How a page shows the words of an uploaded document: what iPhone's DocumentPage.swift draws, for a phone with no
 * markdown of its own. Held to `document-text-cases.json`. Kept apart from document-blocks.ts, which the website
 * packs: Safari before 16.4 cannot read the lookbehind.
 */

export interface InlineRun {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
  strike?: true;
}

/** An escape, code, a link, a strike, underscores that touch no word, stars. */
const INLINE = /\\([!-/:-@[-`{-~])|`([^`]+)`|\[([^\]]+)\]\([^()\s]*\)|~~(?=\S)([\s\S]+?)(?<=\S)~~|(?<!\w)(_{1,3})(?=[^\s_])([\s\S]+?)(?<![\s_])\5(?!\w)|(\*{1,3})(?=[^\s*])([\s\S]+?)(?<![\s*])\7(?!\*)/g;

/** A link is its words alone: words from an uploaded file never open anything. */
export function inlineRuns(text: string, style: Omit<InlineRun, 'text'> = {}): InlineRun[] {
  const runs: InlineRun[] = [];
  let at = 0;
  const plain = (words: string) => { if (words) runs.push({ text: words, ...style }); };
  for (const match of text.matchAll(INLINE)) {
    plain(text.slice(at, match.index));
    at = match.index + match[0].length;
    const [, escaped, code, link, strike, low, lowWords, star, starWords] = match;
    if (escaped) plain(escaped);
    else if (code) runs.push({ text: code, ...style, code: true });
    else if (link) runs.push(...inlineRuns(link, style));
    else if (strike) runs.push(...inlineRuns(strike, { ...style, strike: true }));
    else {
      const marker = low ?? star;
      const words = lowWords ?? starWords;
      if (!marker || !words) throw new Error('Emphasis needs a marker and text');
      const marks = marker.length;
      runs.push(...inlineRuns(words, { ...style, ...(marks > 1 && { bold: true }), ...(marks !== 2 && { italic: true }) }));
    }
  }
  plain(text.slice(at));
  return runs;
}

/** A table too wide for its page: each row under its first cell, every other cell after its column's name. */
export function stackedRows([header = [], ...rows]: string[][]): { name: string; rest: string }[] {
  return rows.map(([name = '', ...cells]) => ({ name, rest: cells.map((cell, index) => (header[index + 1] ? `${header[index + 1]} ${cell}` : cell)).join(' · ') }));
}
