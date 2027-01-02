import { documentBlocks, WEB_BLOCK_RULES, type DocumentBlock } from '@roadmap/health-core/document-blocks';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMarkdown(md: string): string {
  const lines = md.split('\n');
  const html: string[] = [];
  let inList = false;
  let inTable = false;
  let isHeaderRow = false;

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      if (/^\|[\s\-:|]+\|$/.test(line.trim())) continue;

      if (!inTable) {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push('<div class="md-table-wrap"><table class="md-table">');
        inTable = true;
        isHeaderRow = true;
      }
      const cells = line.trim().slice(1, -1).split('|').map(c => inlineFormat(escapeHtml(c.trim())));
      const tag = isHeaderRow ? 'th' : 'td';
      isHeaderRow = false;
      html.push(`<tr>${cells.map(c => `<${tag}>${c}</${tag}>`).join('')}</tr>`);
      continue;
    } else if (inTable) {
      html.push('</table></div>');
      inTable = false;
    }

    const headerMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headerMatch) {
      if (inList) { html.push('</ul>'); inList = false; }
      const level = headerMatch[1].length;
      html.push(`<h${level + 1}>${inlineFormat(escapeHtml(headerMatch[2]))}</h${level + 1}>`);
      continue;
    }

    if (/^[\-\*]\s+/.test(line)) {
      if (!inList) { html.push('<ul>'); inList = true; }
      html.push(`<li>${inlineFormat(escapeHtml(line.replace(/^[\-\*]\s+/, '')))}</li>`);
      continue;
    } else if (inList) {
      html.push('</ul>');
      inList = false;
    }

    if (line.trim() === '') {
      continue;
    }

    html.push(`<p>${inlineFormat(escapeHtml(line))}</p>`);
  }

  if (inList) html.push('</ul>');
  if (inTable) html.push('</table></div>');

  return html.join('\n');
}

export function renderDocumentMarkdown(md: string, title: string | null): string {
  return documentBlocks(md, title, WEB_BLOCK_RULES).map(renderBlock).join('\n');
}

function renderBlock(block: DocumentBlock): string {
  const text = (value: string) => inlineFormat(escapeHtml(value));
  switch (block.kind) {
    case 'heading': {
      const tag = `h${Math.min(block.level + 1, 6)}`;
      return `<${tag}>${text(block.text)}</${tag}>`;
    }
    case 'paragraph':
      return `<p>${text(block.text)}</p>`;
    case 'bullets':
      return ['<ul>', ...block.items.map((item) => `<li>${text(item)}</li>`), '</ul>'].join('\n');
    case 'numbered':
      return ['<ol class="md-numbered">', ...block.items.map((item) => `<li><span class="md-marker">${escapeHtml(item.marker)}</span> ${text(item.text)}</li>`), '</ol>'].join('\n');
    case 'table':
      return [
        '<div class="md-table-wrap"><table class="md-table">',
        ...block.rows.map((row, index) => {
          const tag = index === 0 ? 'th' : 'td';
          return `<tr>${row.map((cell) => `<${tag}>${text(cell)}</${tag}>`).join('')}</tr>`;
        }),
        '</table></div>',
      ].join('\n');
  }
}

// Escape HTML before applying inline formatting.
function inlineFormat(text: string): string {
  return text
    // A star between two digits is a lab unit (10*3/uL), never emphasis.
    .replace(/(\d)\*(?=\d)/g, '$1&#42;')
    // So are the two stars of 10**9/L.
    .replace(/10\*\*(?=\d+ ?\/)/g, '10&#42;&#42;')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, text, url) => {
      if (!/^https:\/\//i.test(url)) return text;
      return `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
    });
}
