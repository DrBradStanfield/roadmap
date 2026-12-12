/**
 * US-78 AC3 and AC5: the visit notes' rules, over every state and event below, and the case table a Swift port
 * replays. The table (`__fixtures__/visit-notes-cases.json`) is generated from `transition`, never written by hand:
 * after a change to the rules, regenerate with `npx vitest run <this file> -u` and check each changed case.
 * Each case is one line: {state, event, next}, the state and event by name; `states` and `events` hold them.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { EMPTY_VISIT_NOTES, MAX_ITEMS, MAX_OWN_TEXT, VISIT_QUESTIONS, transition, type VisitEvent, type VisitItem, type VisitNotes } from './visit-notes';

const own = (id: string, text: string, done = false): VisitItem => ({ id, done, kind: 'own', text });
const twentyNine = Array.from({ length: 29 }, (_, n) => own(`n${n + 1}`, 'q'));

const STATES: Record<string, VisitNotes> = {
  empty: EMPTY_VISIT_NOTES,
  guide: { items: [{ id: 'guide:apob', done: false, kind: 'guide', guide: 'apob' }] },
  mixed: { items: [{ id: 'guide:weight-sugar', done: true, kind: 'guide', guide: 'weight-sugar' }, own('a', 'Ask about my knee')] },
  full: { items: [...twentyNine, { id: 'guide:protein', done: false, kind: 'guide', guide: 'protein' }] },
  // An own item whose id is a guide's: toggling that guide never touches it.
  collide: { items: [own('guide:apob', 'x')] },
};

const EVENTS: Record<string, VisitEvent> = {
  toggleApob: { type: 'guideToggled', guide: 'apob' },
  toggleProtein: { type: 'guideToggled', guide: 'protein' },
  addTrimmed: { type: 'ownAdded', id: 'b', text: '  Ask about sleep  ' },
  addBlank: { type: 'ownAdded', id: 'b', text: '  \n ' },
  add200: { type: 'ownAdded', id: 'b', text: 'x'.repeat(200) },
  add201: { type: 'ownAdded', id: 'b', text: 'x'.repeat(201) },
  // Code points, not UTF-16 units: 200 emoji are 400 units and still fit.
  add200Emoji: { type: 'ownAdded', id: 'b', text: '\u{1F600}'.repeat(200) },
  add201Emoji: { type: 'ownAdded', id: 'b', text: '\u{1F600}'.repeat(201) },
  addSameId: { type: 'ownAdded', id: 'a', text: 'Again' },
  checkA: { type: 'checked', id: 'a', done: true },
  uncheckA: { type: 'checked', id: 'a', done: false },
  checkApob: { type: 'checked', id: 'guide:apob', done: true },
  uncheckWeight: { type: 'checked', id: 'guide:weight-sugar', done: false },
  removeA: { type: 'removed', id: 'a' },
  removeProtein: { type: 'removed', id: 'guide:protein' },
  removeMissing: { type: 'removed', id: 'zz' },
  erased: { type: 'erased' },
};

/** A guide item by its id, an own item as id(code points), a tick as `*`. */
const render = (notes: VisitNotes) =>
  notes.items.map((i) => (i.kind === 'guide' ? i.id : `${i.id}(${Array.from(i.text).length})`) + (i.done ? '*' : '')).join(',');

const N = render({ items: twentyNine });
const S = 'same';
// One row per state, one column per event, in EVENTS' order. `same`: the very notes passed in come back.
const TABLE: Record<string, string[]> = {
  empty: ['guide:apob', 'guide:protein', 'b(15)', S, 'b(200)', S, 'b(200)', S, 'a(5)', S, S, S, S, S, S, S, S],
  guide: ['', 'guide:apob,guide:protein', 'guide:apob,b(15)', S, 'guide:apob,b(200)', S, 'guide:apob,b(200)', S, 'guide:apob,a(5)', S, S, 'guide:apob*', S, S, S, S, ''],
  mixed: ['guide:weight-sugar*,a(17),guide:apob', 'guide:weight-sugar*,a(17),guide:protein', 'guide:weight-sugar*,a(17),b(15)', S, 'guide:weight-sugar*,a(17),b(200)', S,
    'guide:weight-sugar*,a(17),b(200)', S, S, 'guide:weight-sugar*,a(17)*', S, S, 'guide:weight-sugar,a(17)', 'guide:weight-sugar*', S, S, ''],
  full: [S, N, S, S, S, S, S, S, S, S, S, S, S, S, N, S, ''],
  collide: [S, 'guide:apob(1),guide:protein', 'guide:apob(1),b(15)', S, 'guide:apob(1),b(200)', S, 'guide:apob(1),b(200)', S, 'guide:apob(1),a(5)', S, S, 'guide:apob(1)*', S, S, S, S, ''],
};

/** Freezes every level, so a transition that mutated its input would throw. */
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') { Object.values(value).forEach(frozen); Object.freeze(value); }
  return value;
}

describe('US-78 AC5: the visit notes, state by event', () => {
  for (const [state, row] of Object.entries(TABLE)) {
    Object.keys(EVENTS).forEach((event, n) => {
      it(`${state} + ${event} → ${row[n] === S ? 'unchanged' : row[n] || 'empty'}`, () => {
        const before = frozen(structuredClone(STATES[state]));
        const next = transition(before, EVENTS[event]);
        if (row[n] === S) expect(next).toBe(before);
        else expect(render(next)).toBe(row[n]);
      });
    });
  }

  it('keeps an own question trimmed, unticked, at the end', () => {
    expect(transition(STATES.guide, EVENTS.addTrimmed).items.at(-1)).toEqual({ id: 'b', done: false, kind: 'own', text: 'Ask about sleep' });
  });

  it('fixes the caps and the four guides\' lines (Brad 2026-12-11)', () => {
    expect([MAX_OWN_TEXT, MAX_ITEMS]).toEqual([200, 30]);
    expect(STATES.full.items).toHaveLength(MAX_ITEMS);
    expect(VISIT_QUESTIONS).toEqual({
      'weight-sugar': 'Ask about weight & blood sugar options (including GLP-1s)',
      apob: 'Ask about lowering ApoB & cholesterol (including statins)',
      'blood-pressure': 'Ask about blood pressure goals and options',
      protein: 'Ask about daily protein needs',
    });
  });
});

describe('US-78 AC3: the notes read no record', () => {
  it('visit-notes.ts imports nothing, so it reaches no record or plan code', async () => {
    const out = await build({ entryPoints: [join(__dirname, 'visit-notes.ts')], bundle: true, write: false, metafile: true, platform: 'neutral', format: 'esm', logLevel: 'silent' });
    const inputs = Object.keys(out.metafile.inputs);
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).toMatch(/packages\/health-core\/src\/visit-notes\.ts$/);
    expect(readFileSync(join(__dirname, 'visit-notes.ts'), 'utf8')).not.toMatch(/\bimport\b|\brequire\(/);
  });
});

describe('US-78: the case table a Swift port replays', () => {
  it('equals the committed table, generated from transition', async () => {
    const cases = Object.keys(STATES).flatMap((state) => Object.keys(EVENTS).map((event) => ({ state, event, next: transition(STATES[state], EVENTS[event]) })));
    expect(cases).toHaveLength(Object.keys(STATES).length * Object.keys(EVENTS).length);
    const head = { reference: 'packages/health-core/src/visit-notes.ts transition', maxOwnText: MAX_OWN_TEXT, maxItems: MAX_ITEMS, questions: VISIT_QUESTIONS, states: STATES, events: EVENTS };
    const body = JSON.stringify(head, null, 2).replace(/\n}$/, `,\n  "cases": [\n${cases.map((c) => `    ${JSON.stringify(c)}`).join(',\n')}\n  ]\n}\n`);
    expect(JSON.parse(body).cases).toEqual(cases);
    await expect(body).toMatchFileSnapshot('./__fixtures__/visit-notes-cases.json');
  });
});
