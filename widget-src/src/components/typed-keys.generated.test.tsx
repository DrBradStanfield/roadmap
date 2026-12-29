// @vitest-environment jsdom
/**
 * US-02 AC4c: random keys in the boxes that move the focus on by themselves: feet and inches, height and weight, and a
 * pressure. Whatever is typed, what saves is what the boxes then plainly read, or the value before stays.
 * KEYS_N and KEYS_OUT run more of them and write every outcome, to compare two versions. Synthetic values only.
 */
import { act, useState } from 'react';
import { appendFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render } from '@testing-library/react';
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

type Op = ['key' | 'word' | 'paste' | 'compose', string] | ['back' | 'tab' | 'untab' | 'pause'];
type Form = 'ft' | 'cm' | 'bp';
interface Run { form: Form; saved: number[]; caret: boolean; gap: number; safari: boolean; ops: Op[] }
const IDS = { ft: ['heightFeet', 'heightInches', 'weightKg'], cm: ['heightCm', 'weightKg'], bp: ['sys', 'dia'] };

function random(seed: number) {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const STARTS = {
  ft: ["5'10", "5'6", '56', '5 6', "6'1", '5 ft 5', "5'11 150", '5\t6', '5', "5'12", 'less than 6'],
  cm: ['178', '178 80', '178 cm 80', '178\t80', '182,5', '95', '178 or less'],
  bp: ['120/80', '12080', '90/60', '95.67', '12.8', '128.5', '120\t80', '120 mmHg 80', '12/8', '95 67'],
};
function make(form: Form, seed: number): Run {
  const r = random(seed), pick = <X,>(list: readonly X[]): X => list[Math.floor(r() * list.length)];
  const op = (): Op => {
    const n = r();
    if (n < .42) return ['key', pick([...'0123456789566811'])];
    if (n < .62) return ['key', pick([...' .,/\'"-<lcmft'])];
    if (n < .72) return ['back'];
    if (n < .79) return ['tab'];
    if (n < .82) return ['untab'];
    if (n < .87) return ['pause'];
    if (n < .91) return ['word', pick(['less', ' than ', 'about', '6', '10', '80', 'ft', 'cm '])];
    if (n < .94) return ['paste', pick(['5', '6', '10', "5'6", '178', '80 kg', '128', '95.67', 'less than 6', ' '])];
    return ['compose', pick(['5', '6', '1', '8', 'less', ' ', '.', '10'])];
  };
  const ops: Op[] = r() < .6 ? [...pick(STARTS[form])].map((k): Op => (k === '\t' ? ['tab'] : ['key', k])) : [];
  for (let n = Math.floor(r() * (ops.length ? 4 : 9)); n > 0; n--) ops.splice(Math.floor(r() * (ops.length + 1)), r() < .3 ? 1 : 0, op());
  const saved = r() < .4 ? [] : form === 'bp' ? [120, 80] : [pick([177.8, 179]), ...(r() < .5 ? [80] : [])];
  return { form, saved, caret: r() < .5, gap: pick([5, 60, 300]), safari: r() < .5, ops };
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
function type({ form, saved, caret, gap, safari, ops }: Run) {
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
  const first = at(IDS[form][0]);
  all(first);
  if (caret) { if (first.type === 'number') raw.delete(first); else first.setSelectionRange(9, 9); }
  const values = () => (form === 'bp' ? [] : [inputs.heightCm, inputs.weightKg]), kept = [new Set(values().slice(0, 1)), new Set(values().slice(1))];
  let group = now()?.id === 'weightKg' ? 1 : 0;
  for (const [what, text = ''] of ops) {
    const box = now(), here = box?.id === 'weightKg' ? 1 : 0;
    if (here !== group || !box) { kept[group].add(values()[group]); group = here; } // left, so that number is finished
    if (!box) break;
    if (what === 'pause') wait(900);
    else if (what === 'key') { if (fireEvent.keyDown(box, { key: text }) && asked(text)) put(text, 'insertText'); }
    else if (what === 'word') { if (asked(text)) put(text, 'insertText'); }
    else if (what === 'paste') { if (fireEvent(box, createEvent.paste(box, { clipboardData: { getData: () => text } }))) put(text, 'insertFromPaste'); }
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
        if (box.type !== 'number') set(box, cut, Math.min(from + text.length, cut.length), { inputType: 'insertText', data: text });
      } else if (after && asked(text)) put(text, 'insertText');
    } else {
      const next = IDS[form][IDS[form].indexOf(box.id) + (what === 'tab' ? 1 : -1)];
      if (fireEvent.keyDown(box, { key: 'Tab', shiftKey: what === 'untab' })) { if (next && at(next)) all(at(next)); else act(() => box.blur()); }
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
  return { boxes, after, says, kept: kept.map(k => [...k]) };
}

/** What the boxes plainly read, by a reader of its own: a number, alone or with its unit; undefined when it is not one. */
function plain(form: Form, boxes: string[]): Array<number | null | undefined> {
  const one = (text: string, unit: string) => { const m = new RegExp(`^[\\s'"/]*(\\d+(?:[.,]\\d*)?|[.,]\\d+)?[\\s/]*(?:${unit})?[\\s'"/]*$`, 'i').exec(text); return !m || (text && !m[1]) ? undefined : m[1] ? Number(m[1].replace(',', '.')) : null; };
  if (form === 'bp') return boxes.map(b => (/[.,]/.test(b) ? undefined : one(b, 'mmhg')));
  const weight = one(boxes.at(-1)!, form === 'ft' ? 'lbs?|#' : 'kgs?'), kg = weight && form === 'ft' ? weight * .45359237 : weight;
  if (form === 'cm') return [one(boxes[0], 'cm'), kg];
  const feet = one(boxes[0], "ft|'"), inches = one(boxes[1], 'in|"');
  return [feet === undefined || inches === undefined || (inches ?? 0) > 11 || (feet ?? 0) > 9 ? undefined : feet === null && inches === null ? null : (feet ?? 0) * 30.48 + (inches ?? 0) * 2.54, kg];
}
const near = (a: number | null | undefined, b: number | null | undefined) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < .06);

const FROM = Number(process.env.KEYS_FROM ?? 0), N = Number(process.env.KEYS_N ?? 135), out = process.env.KEYS_OUT;
it.each(['ft', 'cm', 'bp'] as const)('US-02 AC4c: random keys (%s): what saves is what the boxes plainly read, or the value before stays', (form) => {
  const wrong: unknown[] = [];
  for (let seed = FROM + 1; seed <= FROM + N; seed++) {
    const run = make(form, seed), got = type(run), shown = plain(form, got.boxes), before = [run.saved[0] ?? null, run.saved[1] ?? null];
    const same = (i: number) => near(got.after[i], before[i]) || got.kept[i].some(v => near(got.after[i], v));
    // 179 cm is shown as 5 ft 10 and stays 179; a box left shows its number rounded.
    const read = (i: number) => near(got.after[i], shown[i]) || (i === 1 && form !== 'bp' && same(i) && !got.boxes.at(-1)!.trim()) || (form !== 'bp' && typeof shown[i] === 'number' && typeof got.after[i] === 'number' && Math.abs(shown[i]! - got.after[i]!) < (same(i) && i === 0 ? 1.3 : .51));
    if (out) appendFileSync(out, `${JSON.stringify({ seed, ...run, ...got, shown })}\n`);
    if (![0, 1].every(i => read(i) || (same(i) && got.says) || (form === 'bp' && same(i)))) wrong.push({ seed, ...run, ...got });
  }
  expect(out ? [] : wrong).toEqual([]);
}, 900_000);
