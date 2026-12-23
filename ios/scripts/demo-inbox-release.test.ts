// US-82 AC13: the pretend Dropbox and lab reader (`DemoInbox`) exist in Debug builds only. The Release build is the real
// check: it does not compile a use of them. CI builds Debug only, so this test keeps the `#if DEBUG` fences in place.
import { readCode } from '../../tests/source-code.mjs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const APP = join(__dirname, '..', 'HealthRoadmap');

/** The lines a Release build compiles. */
function released(text: string): string[] {
  const kept: string[] = [], open: boolean[] = [];
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (/^#if\b/.test(line)) open.push(!/\bDEBUG\b/.test(line));
    else if (/^#else\b/.test(line)) open.push(!open.pop());
    else if (/^#endif\b/.test(line)) open.pop();
    else if (open.every(Boolean)) kept.push(line);
  }
  return kept;
}

it('US-82 AC13: no line of a Release build names the pretend Inbox', () => {
  const files = (readdirSync(APP, { recursive: true }) as string[]).filter((f) => f.endsWith('.swift'));
  const texts = files.map((f) => ({ f, text: readCode(join(APP, f)) }));
  expect(texts.filter(({ text }) => /DemoInbox/.test(text)).length, 'the file itself and its uses').toBeGreaterThan(3);
  expect(texts.flatMap(({ f, text }) => released(text).filter((l) => /DemoInbox|demo-inbox/.test(l)).map((l) => `${f}: ${l}`))).toEqual([]);
  expect(released(texts.find(({ f }) => f === 'App/DemoInbox.swift')!.text).filter(Boolean)).toEqual([]);
});

it('reads the fences it relies on', () => {
  expect(released('a\n#if DEBUG\nb\n#if targetEnvironment(simulator)\nc\n#endif\n#else\nd\n#endif\n#if os(iOS)\ne\n#endif')).toEqual(['a', 'd', 'e']);
});
