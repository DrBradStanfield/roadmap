// US-06 AC36: the iPhone's add-a-supplement search asks its rows through the optional door supplementSearchJson, as the
// app loads it (bundle.ts, the envelope). Every name row of the shared table answers through the door as health-core's
// supplementSearchOptions does; SupplementSheetTableTests replays the same rows in the app's real engine.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { engine } from './bundle';

const { names } = JSON.parse(readFileSync(join(__dirname, '../../packages/health-core/src/__fixtures__/supplement-sheet-cases.json'), 'utf8')) as
  { names: { name: string; search: string; choices: string[]; taken: string[]; state: string; options: string[] }[] };
const door = engine.supplementSearchJson as (ask: string) => { ok: boolean; value?: string; kind?: string };
const ask = (search: string, choices: string[], taken: string[]) =>
  JSON.stringify({ search, choices: choices.map((name) => ({ key: `key-${name}`, name })), taken });

describe('supplementSearchJson (US-06 AC36)', () => {
  it('holds rows of every state, and one with matches and the typed name', () => {
    expect(new Set(names.map((n) => n.state))).toEqual(new Set(['empty', 'listed', 'recorded', 'new']));
    expect(names.some((n) => n.options.length > 1 && n.options.at(-1)!.startsWith('+ '))).toBe(true);
  });

  it.each(names)('$name', ({ search, choices, taken, state, options }) => {
    const answered = door(ask(search, choices, taken));
    expect(answered.ok).toBe(true);
    const value = JSON.parse(answered.value as string) as { state: string; options: { kind: string; key: string | null; name: string }[] };
    expect(value.state).toBe(state);
    expect(value.options.map((o) => (o.kind === 'choice' ? o.name : `+ ${o.name}`))).toEqual(options);
    for (const o of value.options) expect(o.key).toBe(o.kind === 'choice' ? `key-${o.name}` : null);
  });

  it('refuses an ask that does not read, never guessing a list', () => {
    for (const bad of ['', '{}', JSON.stringify({ search: 'a', choices: [] }), JSON.stringify({ search: 'a', choices: [{ key: 'k' }], taken: [] }),
      JSON.stringify({ search: 'a', choices: [], taken: [], extra: 1 })]) {
      expect(door(bad), bad).toMatchObject({ ok: false, kind: 'failed' });
    }
  });
});
