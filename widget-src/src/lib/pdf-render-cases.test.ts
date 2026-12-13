import { it } from 'vitest';
import { checkTable } from './case-table.test-helpers';
import { PDF_READ_RULES } from './pdf-read-rules';

it('US-52 AC26 shares the requested scan size before pixel rounding', async () => {
  const pages = [
    { name: 'Letter', width: 612, height: 792 },
    { name: 'A4', width: 595, height: 842 },
    { name: 'panorama', width: 14400, height: 612 },
    { name: '12 MP', width: 4032, height: 3024 },
    { name: 'rotated', width: 3024, height: 4032 },
  ];
  await checkTable('pdf-render', 'PDFRender', pages.map(page => {
    const scale = PDF_READ_RULES.renderScale(page);
    return { ...page, expected: [page.width * scale, page.height * scale] };
  }));
});
