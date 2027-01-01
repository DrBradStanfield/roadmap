import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, expectTypeOf, it } from 'vitest';
import { liveWords, type BuildWords, type LiveWords } from '../../packages/health-core/src/phone-words';

type SharedGroups = keyof LiveWords & keyof BuildWords;
type Overlap = { [G in SharedGroups]: keyof LiveWords[G] & keyof BuildWords[G] }[SharedGroups];

it('US-83 AC57 keeps BuildWords out of Android live label reads', () => {
  expectTypeOf<Overlap>().toBeNever();
  const allowed = Object.entries(liveWords).flatMap(([group, words]) => Object.keys(words).map(key => `${group}.${key}`));
  const main = join(__dirname, '../app/src/main');
  const reads = new Set<string>();
  for (const path of readdirSync(main, { recursive: true, encoding: 'utf8' })) {
    if (!path.endsWith('.kt')) continue;
    let source = readFileSync(join(main, path), 'utf8');
    if (/(PageWords|ResolvedWords)\.kt$/.test(path)) {
      source = source.replace('fun phoneWord(key: String)', '').replace('phoneWords().phoneWord(key)', '');
    } else expect(source, path).not.toMatch(/::phoneWord\b/);
    if (/(DeletePage|SyncPage|InboxViews|Consent\w*)\.kt$/.test(path)) expect(source, path).not.toMatch(/\bphoneWord\b/);
    for (const match of source.matchAll(/\bphoneWord\s*\(([^)]*)\)/g)) {
      const key = /^"([a-zA-Z]+\.[a-zA-Z]+)"$/.exec(match[1].trim())?.[1];
      expect(allowed, `${path} ${match[0]}`).toContain(key);
      if (key) reads.add(key);
    }
  }
  expect([...reads].sort()).toEqual(allowed.sort());
});
