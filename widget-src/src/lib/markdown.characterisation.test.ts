// US-14 AC17: what the web's markdown renderer makes of each shared input, written on main's code
// before the document viewer moved to health-core's blocks. renderMarkdown still draws the chat's
// answers, so this table must not change; the document viewer's own table is
// markdown-document.characterisation.json.
import { describe, expect, it } from 'vitest';
import { MARKDOWN_INPUTS } from '../../../packages/health-core/src/__fixtures__/document-markdown-inputs';
import { renderDocumentMarkdown, renderMarkdown } from './markdown';

describe('renderMarkdown on the shared inputs (US-14 AC17)', () => {
  it('matches the table written on main', async () => {
    const table = MARKDOWN_INPUTS.map(({ name, md }) => ({ name, html: renderMarkdown(md) }));
    await expect(`${JSON.stringify(table, null, 1)}\n`).toMatchFileSnapshot('./__snapshots__/markdown.characterisation.json');
  });

  // The document viewer's table: the same inputs under their titles. Where it differs from the table
  // above, the difference is one of the four Brad ruled on (US-14 AC17); the test below checks that.
  it('the document viewer matches its own table', async () => {
    const table = MARKDOWN_INPUTS.map(({ name, md, title }) => ({ name, html: renderDocumentMarkdown(md, title) }));
    await expect(`${JSON.stringify(table, null, 1)}\n`).toMatchFileSnapshot('./__snapshots__/markdown-document.characterisation.json');
  });

  it('differs from main only on inputs with a level 5-6 heading, a "+" bullet, a numbered line or a repeated title', () => {
    const changed = MARKDOWN_INPUTS.filter(({ md, title }) => renderDocumentMarkdown(md, title) !== renderMarkdown(md)).map(({ name }) => name);
    expect(changed).toEqual(['clinicLetter', 'titleRepeatedFirst', 'titleRepeatedLevel2', 'headingLevels', 'bulletMarkers', 'numbered', 'numberedYearLed']);
  });
});
