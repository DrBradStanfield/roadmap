// The builder escapes quotes. The live body may use literal quotes in text.
// Never decode inside a tag. There `"` can end an attribute and `&quot;` cannot.
const decodeQuotes = (s) => s.replace(/&(quot|#34);/g, '"').replace(/&(apos|#39);/g, "'");

// Shopify lowercases attribute names and inserts newlines between tags on save.
// Keep attribute values as written so case-only fixes to links or alt text count.
const normTag = (tag) => {
  const t = tag.replace(/("[^"]*"|'[^']*'|=\s*[^\s"'>]+)|[^"'=]+/g, (run, value) => value ?? run.toLowerCase());
  const name = /^<(\w+)/.exec(t)?.[1];
  return name && t.endsWith('/>') ? `${t.slice(0, -2).trimEnd()}></${name}>` : t;
};

// Compare only. Write the rendered HTML to Shopify.
export const norm = (s) => {
  let out = '';
  let start = 0;
  for (let i = s.indexOf('<'); i !== -1; i = s.indexOf('<', start)) {
    let j = i + 1;
    // Only a > outside quotes ends a tag. Leave an unclosed tag as written.
    for (let quote = ''; j < s.length && (quote || s[j] !== '>'); j += 1) {
      if (quote ? s[j] === quote : s[j] === '"' || s[j] === "'") quote = quote ? '' : s[j];
    }
    out += decodeQuotes(s.slice(start, i)) + (j < s.length ? normTag(s.slice(i, j + 1)) : s.slice(i));
    start = j + 1;
  }
  return (out + decodeQuotes(s.slice(start))).replace(/>\s+</g, '><');
};
