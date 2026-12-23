// Keep Sentry-free so scripts and tsx tools can import this module.

// One `key: value` per line. Keep JSON arrays on one line.
export function parseFrontmatter(content: string): Record<string, unknown> | null {
  const match = content.match(/^---\n([\s\S]*?)\n---/);
  if (!match) return null;

  const fm: Record<string, string | unknown[]> = {};
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.+)$/);
    if (!kv) continue;
    const [, key, rawValue] = kv;
    let value: string | unknown[] = rawValue.trim();

    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }

    if (value.startsWith('[')) {
      try { value = JSON.parse(value); } catch {}
    }

    fm[key] = value;
  }
  return fm;
}

// The answer model reads the file without its frontmatter.
export function stripFrontmatter(content: string): string {
  return content.replace(/^---[\s\S]*?---\n\n?/, '');
}
