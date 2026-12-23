// Record text must never be copied into an attribute.
// A React `useId` prefix is a counter. The rest of the token still needs checking.
const ID_ATTRIBUTES = new Set(['id', 'for', 'htmlfor', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-activedescendant', 'list', 'form']);
const REACT_ID = /^:r[0-9a-z]+:/;
const matched = (a: Attr) => (ID_ATTRIBUTES.has(a.name) ? a.value.split(/\s+/).map(t => t.replace(REACT_ID, '')).join(' ') : a.value);
// React mirrors a controlled field's value into the attribute.
const FIELD = ['', 'text', 'number', 'email', 'date', 'search', 'tel'].map(t => (t ? `input[type="${t}"]` : 'input:not([type])')).concat('textarea').join(', ');

// Pass typed and document text and health values (raw and shown), excluding dates and fixed keys.
// Exempt only links in a document's own text. Explain why, as matching elements are skipped entirely.
export function recordTextInAttributes(root: Element, sentinels: readonly string[], exempt: readonly string[] = []): string[] {
  const needles = sentinels.map(s => /^[\d.]+$/.test(s)
    ? new RegExp(`(?<![\\d.])${s.replace(/\./g, '\\.')}(?!\\.?\\d)`)
    : new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'));
  return [root, ...root.querySelectorAll('*')].flatMap(el => {
    if (exempt.some(selector => el.matches(selector))) return [];
    return [...el.attributes]
      .filter(a => !(a.name === 'value' && el.matches(FIELD)))
      .filter(a => needles.some(n => n.test(matched(a))))
      .map(a => `${describe(el)}[${a.name}]="${a.value}"`);
  });
}

function describe(el: Element): string {
  const cls = el.getAttribute('class')?.trim().split(/\s+/)[0];
  return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
}
