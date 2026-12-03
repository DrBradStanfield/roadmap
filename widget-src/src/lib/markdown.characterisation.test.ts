// US-14 AC17: what the web's markdown renderer makes of each shared input, written on main's code
// before the document viewer moved to health-core's blocks. renderMarkdown still draws the chat's
// answers, so this table must not change; the document viewer's own table is
// markdown-document.characterisation.json.
import { describe, expect, it } from 'vitest';
import { MARKDOWN_INPUTS } from '../../../packages/health-core/src/__fixtures__/document-markdown-inputs';
import { renderMarkdown } from './markdown';

describe('renderMarkdown on the shared inputs (US-14 AC17)', () => {
  it('matches the table written on main', async () => {
    const table = MARKDOWN_INPUTS.map(({ name, md }) => ({ name, html: renderMarkdown(md) }));
    await expect(`${JSON.stringify(table, null, 1)}\n`).toMatchFileSnapshot('./__snapshots__/markdown.characterisation.json');
  });
});
