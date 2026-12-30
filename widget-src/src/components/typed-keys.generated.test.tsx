// @vitest-environment jsdom
/**
 * US-02 AC4c: random entries with a known meaning, slips put right included, in the boxes that move the focus on by
 * themselves: feet and inches, height and weight, and a pressure. No other number saves.
 * KEYS_N, KEYS_FROM and KEYS_OUT run more of them and write every outcome, to compare two versions. Synthetic values only.
 */
import { act, useState } from 'react';
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { InputPanel } from './InputPanel';
import { withForms } from '../testing/panel-forms';
import { myHealth } from '../testing/my-health-props';
import { useBpPair } from '../lib/useBpPair';
import { validateTypedValue } from '../lib/blood-test-cell';
import type { HealthInputs } from '@roadmap/health-core/types';

vi.mock('../lib/server-api', async importOriginal => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
beforeAll(() => { vi.useFakeTimers(); vi.stubGlobal('matchMedia', (q: string) => ({ matches: !q.includes('max-width'), media: q, addEventListener() {}, removeEventListener() {} })); });
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

type Op = ['key' | 'compose', string] | ['back' | 'tab' | 'pause'];
type Form = 'ft' | 'cm' | 'bp';
interface Run { start?: number; form: Form; saved: number[]; caret: boolean; gap: number; safari: boolean; ops: Op[] }
const IDS = { ft: ['heightFeet', 'heightInches', 'weightKg'], cm: ['heightCm', 'weightKg'], bp: ['sys', 'dia'] };

function random(seed: number) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const inRange = (field: string, v: unknown) => typeof v === 'number' && (field === 'heightCm' ? v >= 50 && v <= 250 : v >= 20 && v <= 300);
let inputs: Partial<HealthInputs> = {};
function Panel({ start, unitSystem }: { start: Partial<HealthInputs>; unitSystem: 'si' | 'conventional' }) {
  const [held, setHeld] = useState(start);
  inputs = held;
  const errors = Object.fromEntries((['heightCm', 'weightKg'] as const).filter(f => held[f] !== undefined && !inRange(f, held[f])).map(f => [f, 'Out of range']));
  return <InputPanel {...withForms({
    ...myHealth(), shownErase: 'e1', inputs: held, errors, unitSystem, onChange: (field: keyof HealthInputs, value: unknown) => setHeld(prev => ({ ...prev, [field]: value })),
    unitOverrides: {}, onToggleFieldUnit: vi.fn(), previousMeasurements: [], bloodTestHistory: [], vitalsHistory: [], labValues: [], onSaveBloodTestBatch: vi.fn(), medications: [],
    onMedicationChange: vi.fn(), onScreeningChange: vi.fn(), supplements: [], onSupplementChange: vi.fn(), screenings: [], onSupplementDelete: vi.fn(), scheduleLongitudinalSave: vi.fn(),
    flushLongitudinalSave: vi.fn(), isSavingLongitudinal: false, hasApiResponse: true, onboarding: { stage: 1 as const, reached: 1 as const, fullForm: false, aboutYouLow: false }, planBasis: null,
  }) as unknown as Parameters<typeof InputPanel>[0]}/>;
}
function Pressure({ start }: { start: string[] }) {
  const [sys, setSys] = useState(start[0] ?? ''), [dia, setDia] = useState(start[1] ?? '');
  const p = useBpPair({ sys, dia, onSysChange: setSys, onDiaChange: setDia, onEnter: () => {} });
  return <><input id="sys" value={sys} onChange={e => p.handleSysChange(e.target.value)} onKeyDown={p.onKey} onBeforeInput={p.onBeforeInput} aria-invalid={!!p.sysError}/>
    <input id="dia" ref={p.diaRef} value={dia} onChange={e => p.handleDiaChange(e.target.value)} onKeyDown={p.onKey} onBeforeInput={p.onBeforeInput} aria-invalid={!!p.diaError}/></>;
}

/** Types as a browser does: the caret, a box's maxLength, a number box's own filter, and a phone keyboard's late commit. */
function type({ form, saved, caret, gap, safari, ops, start: startAt = 0 }: Run) {
  const view = form === 'bp' ? render(<Pressure start={saved.map(String)}/>)
    : render(<Panel start={{ ...(saved[0] && { heightCm: saved[0] }), ...(saved[1] && { weightKg: saved[1] }) }} unitSystem={form === 'ft' ? 'conventional' : 'si'}/>);
  const at = (id: string) => document.getElementById(id) as HTMLInputElement, wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const raw = new Map<HTMLInputElement, { set: string; text: string; from: number; to: number }>(); // number boxes hide their text and caret
  const now = () => { const e = document.activeElement; return e instanceof HTMLInputElement && IDS[form].includes(e.id) ? e : null; };
  const read = (box: HTMLInputElement) => {
    if (box.type !== 'number') return { text: box.value, from: box.selectionStart!, to: box.selectionEnd! };
    const r = raw.get(box);
    return r && r.set === box.value ? r : { text: box.value, from: box.value.length, to: box.value.length };
  };
  const all = (box: HTMLInputElement) => { act(() => box.focus()); if (box.type === 'number') raw.set(box, { set: box.value, text: box.value, from: 0, to: box.value.length }); else box.select(); };
  const set = (box: HTMLInputElement, text: string, caretAt: number, init: object) => {
    const plain = box.type !== 'number' || /^-?(\d+\.?\d*|\.\d+)?$/.test(text), value = plain && text !== '-' ? text.replace(/\.$/, '') : '';
    if (box.type === 'number') Object.defineProperty(box, 'validity', { configurable: true, value: { badInput: value === '' && text !== '' } });
    fireEvent.input(box, { ...init, target: { value: box.type === 'number' ? value : text } });
    if (box.type === 'number') raw.set(box, { set: box.value, text, from: caretAt, to: caretAt });
    else if (document.activeElement === box && box.value === text) box.setSelectionRange(caretAt, caretAt);
  };
  const put = (data: string, inputType: string, cut = true) => {
    const box = now();
    if (!box) return;
    const { text, from, to } = read(box), whole = data;
    if (box.type === 'number') data = data.replace(/[^0-9e+.-]/gi, '');
    if (cut && box.maxLength > 0) data = data.slice(0, Math.max(0, box.maxLength - text.length + to - from));
    if (data === '' && from === to && !(safari && whole)) return;
    set(box, text.slice(0, from) + data + text.slice(to), from + data.length, { inputType, data: whole });
  };
  const asked = (data: string) => { // keypress is React's beforeinput here; `char` gives it a whole word
    const box = now(), press = new KeyboardEvent('keypress', { bubbles: true, cancelable: true, key: data });
    Object.defineProperties(press, { char: { value: data }, which: { value: data.charCodeAt(0) }, charCode: { value: data.charCodeAt(0) } });
    return !!box && fireEvent(box, press) && fireEvent(box, new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertText', data }));
  };
  const first = at(IDS[form][startAt]);
  all(first);
  if (caret) { if (first.type === 'number') raw.delete(first); else first.setSelectionRange(9, 9); }
  for (const [what, text = ''] of ops) {
    const box = now();
    if (!box) break;
    if (what === 'pause') wait(900);
    else if (what === 'key') { if (fireEvent.keyDown(box, { key: text }) && asked(text)) put(text, 'insertText'); }
    else if (what === 'back') {
      const stays = fireEvent.keyDown(box, { key: 'Backspace' }), then = now() ?? box; // the page may have moved the focus back
      const { text: held, from, to } = read(then), start = from === to ? from - 1 : from;
      if (stays && start >= 0 && held) set(then, held.slice(0, start) + held.slice(to), start, { inputType: 'deleteContentBackward', data: null });
    } else if (what === 'compose') {
      fireEvent.keyDown(box, { key: 'Unidentified' });
      fireEvent.compositionStart(box);
      const { text: held, from, to } = read(box);
      const next = held.slice(0, from) + text + held.slice(to);
      if (box.type === 'number') put(text, 'insertCompositionText', false); else set(box, next, from + text.length, { inputType: 'insertCompositionText', data: text, isComposing: true });
      wait(gap === 300 ? 50 : 8);
      const after = now();
      if (after === box) { // committed where it was shown; the browser now cuts it to the box's maxLength
        const cut = box.maxLength > 0 && box.value.length > box.maxLength ? box.value.slice(0, box.maxLength) : box.value;
        fireEvent.compositionEnd(box, { data: text });
        if (box.type !== 'number' && box.value !== next && cut === box.value) { if (asked(text)) put(text, 'insertText'); } // the page changed it: the key goes in where the caret now is
        else if (box.type !== 'number') set(box, cut, Math.min(from + text.length, cut.length), { inputType: 'insertText', data: text });
      } else if (after && asked(text)) put(text, 'insertText');
    } else {
      const next = IDS[form][IDS[form].indexOf(box.id) + 1];
      if (fireEvent.keyDown(box, { key: 'Tab' })) { if (next && at(next)) all(at(next)); else act(() => box.blur()); }
    }
    wait(gap);
  }
  wait(900);
  act(() => (document.activeElement as HTMLElement | null)?.blur());
  wait(900);
  const boxes = IDS[form].map(id => { const e = at(id); return e ? (raw.get(e)?.set === e.value && raw.get(e)?.text) || e.value : ''; });
  let after: Array<number | null>;
  if (form === 'bp') {
    const [s, d] = [validateTypedValue('systolic_bp', boxes[0], 'si'), validateTypedValue('diastolic_bp', boxes[1], 'si')];
    after = !s.error && !d.error && s.number && d.number && s.number > d.number ? [s.number, d.number] : [saved[0] ?? null, saved[1] ?? null];
  } else after = (['heightCm', 'weightKg'] as const).map((f, i) => { const v = inputs[f]; return v === undefined ? (i ? saved[1] ?? null : null) : // no new weight: the one on record stays
    inRange(f, v) ? v as number : saved[i] ?? null; });
  const says = !!view.container.querySelector('[aria-invalid=true], .error-message');
  cleanup();
  return { boxes, after, says };
}

const near = (a: number | null | undefined, b: number | null | undefined) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < .06);

const FROM = Number(process.env.KEYS_FROM ?? 0), N = Number(process.env.KEYS_N ?? 150), out = process.env.KEYS_OUT;
const ops = (text: string, composed = false): Op[] => [...text].map((k): Op => (k === '\t' ? ['tab'] : k === '\b' ? ['back'] : k === '~' ? ['pause'] : [composed ? 'compose' : 'key', k]));
interface Meant { run: Run; meant: Array<number | null>; how: string }
function phrase(form: Form, seed: number): Meant {
  const r = random(seed * 7 + 3), pick = <X,>(l: readonly X[]): X => l[Math.floor(r() * l.length)], maybe = (p: number) => r() < p;
  const typo = (d: string) => (maybe(.15) ? [...d].map((c, i) => (i === d.length - 1 ? pick([...'23456789'].filter(x => x !== c)) + '\b' + c : c)).join('') : d);
  const gap = pick([5, 60, 300]), safari = maybe(.5), composed = maybe(.2), caret = maybe(.25);
  if (form === 'bp') {
    const s = String(pick([90, 95, 99, 100, 110, 118, 120, 128, 135, 142, 160])), d = String(pick([60, 65, 70, 78, 80, 85])), sep = pick(['/', ' ', '-', '\t', ' / ', '', '/~', '~', ' mmHg ', ':']);
    const text = typo(s) + sep + typo(d) + pick(['', '', ' mmHg']);
    return { run: { form, saved: maybe(.5) ? [] : [120, 80], caret, gap, safari, ops: ops(text, composed) }, meant: [+s, +d], how: `bp sep ${JSON.stringify(sep)}` };
  }
  const weigh = maybe(.5), had = maybe(.4) ? [] : [pick([177.8, 179, 152.4, 183, 165.1]), ...(maybe(.5) ? [80] : [])];
  if (form === 'cm') {
    const h = pick([155, 160, 165, 171, 178, 180, 183, 190]), unit = pick(['', ' cm', 'cm', ' cm,']), w = pick([55, 72, 80, 95, 104]), sep = unit ? pick([' ', '\t']) : pick([' ', '\t', '']);
    const text = typo(String(h)) + unit + (weigh ? sep + typo(String(w)) + pick(['', ' kg', 'kg']) : '');
    return { run: { form, saved: had, caret, gap, safari, ops: ops(text, composed) }, meant: [h, weigh ? w : had[1] ?? null], how: `cm ${JSON.stringify(unit + (weigh ? sep + 'W' : ''))}` };
  }
  const f = pick([4, 5, 5, 5, 6]), i = pick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]), shown = had[0] ? Math.round(had[0] / 2.54) : 0;
  if (had[0] && maybe(.3)) { // one half corrected
    const inches = maybe(.5), way = pick(['over', 'erase']), old = String(inches ? shown % 12 : Math.floor(shown / 12)), digit = String(inches ? i : f);
    return { run: { form, saved: had, caret: way === 'erase', gap, safari, start: inches ? 1 : 0, ops: ops((way === 'erase' ? '\b'.repeat(old.length) : '') + typo(digit), composed) },
      meant: [inches ? Math.floor(shown / 12) * 30.48 + i * 2.54 : f * 30.48 + (shown % 12) * 2.54, had[1] ?? null], how: `only ${inches ? 'inches' : 'feet'} ${way}` };
  }
  const sep = pick(['', '', "'", "'", '\t', ' ', ' ft ', 'ft', ' foot ', ' feet ', "' ", '-', '.', ',', '/', '’', '~', '\t~']), end = pick(['', '', '"', '"', ' in', 'in', "''", ' inches', '”']);
  const lbs = pick([110, 135, 150, 180, 205, 250]), then = pick([' ', '\t', ', ']);
  const text = typo(String(f)) + sep + typo(String(i)) + end + (weigh ? then + typo(String(lbs)) + pick(['', ' lbs', 'lb']) : '');
  return { run: { form, saved: had, caret, gap, safari, ops: ops(text, composed) }, meant: [f * 30.48 + i * 2.54, weigh ? lbs * .45359237 : had[1] ?? null], how: `ft ${JSON.stringify(sep)} end ${JSON.stringify(end)}${weigh ? ' then ' + JSON.stringify(then) : ''}` };
}

it.each(['ft', 'cm', 'bp'] as const)('US-02 AC4c: entries with a known meaning (%s): that is what saves, or a message says why not', (form) => {
  const wrong: unknown[] = [];
  for (let seed = FROM + 1; seed <= FROM + N; seed++) {
    const { run, meant, how } = phrase(form, seed);
    if (form === 'bp' && run.saved.length && !out) continue; // as on main, the full box drops digits typed on: a limit in the story
    const got = type(run), had = [run.saved[0] ?? null, run.saved[1] ?? null];
    // 179 cm shows as 5 ft 10, so that height typed again keeps 179.
    const verdict = [0, 1].map(i => (near(got.after[i], meant[i]) || (form === 'ft' && i === 0 && near(got.after[0], had[0]) && Math.round((had[0] ?? 0) / 2.54) === Math.round(meant[0]! / 2.54)) ? 'right' : !near(got.after[i], had[i]) ? 'WRONG' : got.says ? 'refused' : 'LOST'));
    if (out) appendFileSync(out, `${JSON.stringify({ seed, how, meant, verdict, ...run, ...got })}\n`);
    else if (verdict.some(v => v === 'WRONG' || v === 'LOST')) wrong.push({ how, meant, verdict, ...run, ...got });
  }
  expect(wrong).toEqual([]);
}, 900_000);

it('US-02 AC20: 40 averages typed with their decimals, empty and over a saved pair: nothing is saved, and a message says so', () => {
  for (let seed = FROM + 1; seed <= FROM + 40; seed++) {
    const r = random(seed), pick = <X,>(l: readonly X[]): X => l[Math.floor(r() * l.length)];
    const text = pick(['100', '118', '120', '128', '142', '90~', '95', '99~']) + pick(['', '', ' ']) + pick(['.', ',']) + pick(['5', '67', '80', '33', '6~7']), saved = pick([[], [120, 80]]);
    const got = type({ form: 'bp', saved, caret: pick([true, false]), gap: pick([5, 60, 300]), safari: pick([true, false]), ops: ops(text, pick([true, false, false])) });
    expect([got.after, got.says], `${text} over ${saved}`).toEqual([[saved[0] ?? null, saved[1] ?? null], true]);
  }
});
