/**
 * US-64 AC46: the cross-origin allow-list is exactly the two front doors (localhost is never approved,
 * Brad 2026-06-10), corsHeaders answers only those, only the allow-list module sets the Allow-Origin
 * header, and it never answers `*`. No other test calls corsHeaders directly.
 * A source scan guards against accident, not intent: string building can get past it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { productionFiles, ROOT } from '../../scripts/file-size-baseline.mjs';
import { ALLOWED_ORIGINS, corsHeaders } from './local-first-route.server';

const FRONT_DOORS = ['https://drbradstanfield.github.io', 'https://drstanfield.com'];
const allowOrigin = (origin: string | null) =>
  corsHeaders(new Request('https://example.test/api', origin === null ? {} : { headers: { Origin: origin } }))['Access-Control-Allow-Origin'];

describe('US-64 AC46: the CORS allow-list', () => {
  it('is exactly the two front doors: adding or removing one is a change to this test', () => {
    expect([...ALLOWED_ORIGINS].sort()).toEqual(FRONT_DOORS);
  });

  it('corsHeaders echoes an allowed origin and answers no other with the header', () => {
    for (const origin of FRONT_DOORS) expect(allowOrigin(origin)).toBe(origin);
    const refused = [null, 'null', '', 'https://other.example', 'http://localhost:3000', 'http://127.0.0.1', 'http://[::1]',
      'http://drstanfield.com', 'https://sub.drstanfield.com', 'https://drstanfield.com.other.example', 'https://notdrstanfield.com'];
    expect(refused.filter((o) => allowOrigin(o) !== undefined)).toEqual([]);
  });

  // A comment or string naming the header in a quoted key or a .set( call counts: reword it.
  // test-helpers files load only under vitest and never ship, so they are not scanned.
  const app = productionFiles().map(([f]: [string, number]) => f).filter((f: string) => f.startsWith('app/') && !f.includes('.test-helpers.'))
    .map((f: string) => ({ f, text: readFileSync(join(ROOT, f), 'utf8') }));
  const setting = (pattern: RegExp) => app.filter(({ text }) => pattern.test(text)).map(({ f }) => f);

  it('only the allow-list module sets the Allow-Origin header, so an echo or a constant elsewhere fails', () => {
    expect(setting(/['"`]Access-Control-Allow-Origin['"`]\s*:|\.set\(\s*['"`]Access-Control-Allow-Origin['"`]/i))
      .toEqual(['app/lib/local-first-route.server.ts']);
  });

  it('no production file under app/ sets Access-Control-Allow-Origin to *', () => {
    expect(setting(/Access-Control-Allow-Origin['"`]?\s*[:,]\s*['"`]\*/i)).toEqual([]);
  });
});
