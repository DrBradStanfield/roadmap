const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g;

export function numberPaths(value: unknown, n: number): string[] {
  const digits = String(n).replace(/[.+-]/g, '\\$&');
  const token = new RegExp(`(?<![\\w.])${digits}(?!\\w|\\.\\d)`);
  const found: string[] = [];
  const seen = new Set<object>();
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'number') { if (v === n) found.push(path); return; }
    if (typeof v === 'string') { if (token.test(v.replace(UUID, ' ').replace(ISO_TIME, ' '))) found.push(path); return; }
    if (v === null || typeof v !== 'object' || seen.has(v)) return;
    seen.add(v);
    for (const [key, child] of Object.entries(v)) walk(child, `${path}.${key}`);
  };
  walk(value, '$');
  return found;
}
