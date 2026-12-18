import { it } from 'vitest';
import { cutText } from '@roadmap/health-core/cut-text';
import { checkTable } from './case-table.test-helpers';

it('US-12 AC38 keeps text within the remaining page budget', async () => {
  const rows: [string, string, number][] = [
    ['exact fit', '123.45', 6],
    ['no room', 'abc', 0],
    ['plain letters', 'abcd', 3],
    ['backs out of a decimal', '123.45', 3],
    ['space before a number', 'A 123.45', 5],
    ['line end before a space', 'A\nB CDE', 5],
    ['before a combining mark', 'Ae\u0301B', 2],
    ['no-break space', 'A\u00a0123.45', 5],
    ['next line is no space', 'A\u0085123.45', 5],
    ['whole accent', 'Ae\u0301B', 3],
    ['between surrogates', 'A😀B', 2],
    ['whole pair', 'A😀B', 3],
  ];
  await checkTable('pdf-cut', 'PDFCut', rows.map(([name, text, limit]) => {
    const kept = cutText(text, limit);
    return { name, text, limit, expected: { kept, truncated: kept.length < text.length } };
  }));
});
