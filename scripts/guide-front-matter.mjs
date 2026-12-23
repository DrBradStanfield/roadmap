const unquote = (value) => {
  const quoted = /^"((?:[^"\\]|\\[\s\S])*)"$/.exec(value);
  return quoted ? quoted[1].replace(/\\(["\\])/g, '$1') : value;
};

// A block that may have run into the body must give no metadata.
export const frontMatter = (md) => {
  const lines = md.split('\n');
  const end = lines.indexOf('---', 1);
  const block = lines.slice(1, end);
  if (lines[0] !== '---' || end < 2 || end === lines.length - 1 || block.some((l) => /^(?:---|\s|$)/.test(l))) return null;
  const pairs = block.filter((l) => l.includes(':')).map((l) => {
    const i = l.indexOf(':');
    return [l.slice(0, i), unquote(l.slice(i + 1).trim())];
  });
  const meta = Object.fromEntries(pairs);
  return Object.keys(meta).length === pairs.length ? meta : null;
};
