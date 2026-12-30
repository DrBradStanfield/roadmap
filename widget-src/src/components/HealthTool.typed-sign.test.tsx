// @vitest-environment jsdom
/**
 * US-02 AC4b, AC4c: text with a sign ("<5") or words ("less than 0.1"), typed or pasted, stays in the box with its
 * message, and no route saves it. A number followed only by the box's own unit ("5.2 mmol/L") saves that number.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import { NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';
import { SUPPLEMENT_DOSE_REFUSED } from '@roadmap/health-core/supplement-dose';
import { PRESSURE_ORDER } from '@roadmap/health-core/validation';
import { INCHES_OVER } from '../widgets/boxes';
import { addLabValue, getShownErase, saveScreening, saveSupplement } from '../lib/roadmap-data';
import { openRecordSheet } from '../testing/record-sheet';
import { recordOnDisk, seedGuest, showTables, useHealthToolLifecycle, wait } from '../testing/health-tool-harness';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...(await original<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));
useHealthToolLifecycle({ fakeTimers: true });

type View = ReturnType<typeof render>;
const at = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const press = (selector: string, text = /./) => fireEvent.click([...document.querySelectorAll(selector)].find(b => text.test(b.textContent!))!);
const table = (press: () => void) => () => { if (!at('[data-metric=ldl] .bt-cell-clickable')) showTables(); press(); };
const page = (text: RegExp) => { if (!at('form.md-add')) press('button.md-row', text); };
const BOXES: Record<string, { open: (view: View) => void; box: string; says?: string; words?: string[] }> = {
  'table, new cell': { open: table(() => {}), box: '[data-metric=ldl] .bt-cell-draft input' },
  'table, empty cell': { open: table(() => {}), box: '[data-metric=apob] .bt-cell-backfill input' },
  'table, saved cell': { open: table(() => press('[data-metric=ldl] .bt-cell-clickable')), box: '.bt-cell-correcting input' },
  'table, saved cell of another test': { open: table(() => { if (at('.alr-group-header[aria-expanded=false]')) press('.alr-group-header'); press('.alr-group .bt-cell-clickable'); }), box: '.bt-cell-correcting input' },
  'value page, Add': { open: () => page(/^LDL/), box: 'form.md-add input[type=text]' },
  'value page, Correct': { open: () => { page(/^LDL/); press('.md-history-row button'); }, box: '.bt-cell-correcting input' },
  'other test\'s page, Correct': { open: () => { if (!at('.md-history-row')) press('button.md-row', /^Ferritin/); press('.md-history-row button'); }, box: '.bt-cell-correcting input' },
  'Add a blood test': { open: () => { if (at('.alr-add-form')) return; press('.alr-add-btn', /Add a blood test/); fireEvent.change(at('.alr-add-select'), { target: { value: 'ferritin' } }); }, box: '.alr-add-value' },
  PSA: { open: view => { if (!at('#psa-input')) openRecordSheet(view, /prostate/i); }, box: '#psa-input', says: 'Enter a number', words: ['PSA less than 0.1 ng/mL', '-1,234', '1,234'] },
  'value page, weight': { open: () => page(/^Weight/), box: 'form.md-add input[type=text]' },
  'vitals table, new cell': { open: table(() => {}), box: '[data-metric=weight] .bt-cell-draft input' },
  'vitals table, empty cell': { open: table(() => {}), box: '[data-metric=waist] .bt-cell-backfill input' },
  'vitals table, saved cell': { open: table(() => press('[data-metric=weight] .bt-cell-clickable')), box: '.bt-cell-correcting input' },
  'value page, blood pressure': { open: () => page(/^Blood pressure/), box: 'form.md-add input[type=text]' },
  'vitals table, blood pressure': { open: table(() => {}), box: '.bt-cell-draft input[placeholder=sys]' },
  'supplement dose': { open: () => {}, box: '.supplement-dose', says: SUPPLEMENT_DOSE_REFUSED, words: [] },
};

async function shown() {
  await seedGuest({ sex: 'male', birthYear: 1960, birthMonth: 1, heightCm: 178, unitSystem: 'si' }, [['ldl', 2.5], ['weight', 80]]);
  await addLabValue({ metricName: 'ferritin', unit: 'µg/L', value: 80, day: '2026-09-01' }, getShownErase());
  await saveScreening('prostate_discussion', 'will_screen', getShownErase());
  await saveSupplement('magnesium', 'Magnesium', 200, 'mg', 'active', undefined, getShownErase());
  const view = render(<HealthTool />);
  await waitFor(() => expect(at('[data-topic="screening"] .mh-record-row')).toBeTruthy());
  return view;
}
const saved = async () => {
  const f = await recordOnDisk();
  return [...[...f.measurements, ...(f.labValues ?? [])].map(r => `${r.value} ${r.status}`), `${f.profile.heightCm} cm`, ...f.supplements.map(s => `${s.doseValue} mg`)].sort();
};

// One key as a browser sends it: keydown, keypress (React's beforeinput here, read from `which`), then the insert.
function key(input: HTMLInputElement, k: string) {
  if (!fireEvent.keyDown(input, { key: k })) return;
  if (!fireEvent.keyPress(input, { key: k, charCode: k.charCodeAt(0), which: k.charCodeAt(0) })) return;
  const [from, to] = [input.selectionStart!, input.selectionEnd!];
  const next = input.value.slice(0, from) + k + input.value.slice(to);
  if (k === 'Enter' || (input.maxLength > 0 && next.length > input.maxLength)) return;
  fireEvent.input(input, { inputType: 'insertText', data: k, target: { value: next } });
}
// A browser puts a space between two lines in a text box; jsdom joins them.
const oneLine = (text: string) => text.replace(/\n/g, ' ');
function drop(input: HTMLInputElement, text: string) {
  const event = createEvent.drop(input, { dataTransfer: { getData: () => text } });
  if (fireEvent(input, event)) fireEvent.input(input, { inputType: 'insertFromDrop', data: null, target: { value: oneLine(text) } });
}
function paste(input: HTMLInputElement, text: string) {
  const event = createEvent.paste(input, { clipboardData: { getData: () => text } });
  if (fireEvent(input, event)) fireEvent.input(input, { inputType: 'insertFromPaste', data: text, target: { value: oneLine(text) } });
}
const focus = (input: HTMLInputElement) => { act(() => input.focus()); fireEvent.change(input, { target: { value: '' } }); };
const message = (input: HTMLInputElement) => input.className === 'alr-add-input alr-add-value' ? at('.alr-add-notice')?.textContent
  : input.getAttribute('aria-invalid') === 'true' && document.getElementById(input.getAttribute('aria-describedby')!.split(' ')[0])?.textContent;

const SIGNED = ['<5', '< 5', '≤5', '<=5', '>90', '> 90', '5<', '<', '-5', '5-10', '<5,2', '<0.1', '+5'];
const WORDS = ['1:40', '5/10', '5 10', '5e3', '-0', '1.2.3', '5.4\n2024', 'less than 0.1', '0.1 or less', 'about 5', '5.4 H', '5.4 mg/dL', '5.4 mol/mol'];
const PRESSURE_WORDS = ['<120', '120<', '-120', 'less than 120', '120 or less', 'BP 120', '120 H', '120 kPa'];
const bare = (text: string) => text.replace(/\s/g, '');
it.each(Object.entries(BOXES))('US-02 AC4b, AC4c: %s keeps signs and words, typed or pasted, and saves nothing', async (name, { open, box, says: refusal = NUMERIC_SYNTAX_GUIDANCE, words = [] }) => {
  const view = await shown();
  const before = await saved();
  const psa = name === 'PSA';
  const pressure = /blood pressure/.test(name), dose = name === 'supplement dose';
  for (const text of pressure ? PRESSURE_WORDS : dose ? WORDS : [...SIGNED, ...WORDS, ...words]) for (const route of psa ? ['type', 'paste', 'drop'] : ['type', 'paste']) {
    const says = text === '1,234' ? 'Did you mean 1234 or 1.234?' : text === '1.2.3' && !dose ? 'Enter a number' : refusal;
    if (text.includes('\n') && route === 'type') continue;
    open(view);
    const input = at(box);
    focus(input);
    expect(message(input) || null, 'an empty box says nothing').toBeNull();
    if (route === 'paste') paste(input, text); else if (route === 'drop') drop(input, text); else for (const k of text) key(input, k);
    expect([bare(input.value), message(input)], `${route} ${text}`).toEqual([bare(text), says]);
    key(input, 'Enter');
    if (at('form.md-add')) fireEvent.submit(at('form.md-add'));
    if (at('.md-correction')) press('.md-correction-actions button', /^Save$/);
    if (at('.alr-add-save')) expect((at('.alr-add-save') as unknown as HTMLButtonElement).disabled).toBe(true);
    expect(at('[aria-label="Save PSA"]')).toBeNull();
    expect([input.isConnected, message(input)], `Enter ${text}`).toEqual([true, says]);
    if (/0\.1$|n 120$/.test(text)) act(() => { window.dispatchEvent(new Event('pagehide')); });
    act(() => input.blur());
    fireEvent.focusIn(document.body);
    await wait(700);
    if (!/saved|Correct/.test(name)) expect(at(box).value, `left ${text}`).toBe(input.value);
  }
  expect(await saved()).toEqual(before);
}, 60_000);

it.each<[string, string, string]>([
  ['table, saved cell', '2.6 H', NUMERIC_SYNTAX_GUIDANCE], ['table, saved cell of another test', '<80', NUMERIC_SYNTAX_GUIDANCE], ['value page, Correct', '2.6 H', NUMERIC_SYNTAX_GUIDANCE],
  ['other test\'s page, Correct', '1.2.3', 'Enter a number'], ['vitals table, saved cell', '8000', 'Max 300 kg'],
])('US-02 AC4b: %s left with "%s" closes on its saved value and keeps the message until it is opened again', async (name, text, says) => {
  const view = await shown(), before = await saved(), { open, box } = BOXES[name];
  const leave = async (typed: string) => { open(view); focus(at(box)); for (const k of typed) key(at(box), k); act(() => at(box).blur()); await wait(700); };
  await leave(text);
  const shownMessage = () => [...document.querySelectorAll('.bt-input-error-text')].map(e => e.textContent);
  expect([at(box), shownMessage(), await saved()]).toEqual([null, [says], before]);
  open(view);
  expect(shownMessage()).toEqual([]);
  fireEvent.change(at(box), { target: { value: ' ' } });
  act(() => at(box).blur());
  await wait(700);
  expect([at(box), shownMessage(), await saved()]).toEqual([null, [], before]);
});

it.each(['table, saved cell', 'value page, Correct'])('US-02 AC4b: %s: "2.6 H" left, then 2.7 and Enter: 2.7 is saved and the message is nowhere on the page', async (name) => {
  const view = await shown(), before = await saved(), { open, box } = BOXES[name];
  const type = (text: string) => { open(view); focus(at(box)); at(box).select(); for (const k of text) key(at(box), k); };
  type('2.6 H');
  act(() => at(box).blur());
  await wait(700);
  expect(document.body.textContent).toContain(NUMERIC_SYNTAX_GUIDANCE);
  type('2.7');
  key(at(box), 'Enter');
  await wait(900);
  expect(document.body.textContent).not.toContain(NUMERIC_SYNTAX_GUIDANCE);
  expect(await saved()).not.toEqual(before);
});

it('US-02 AC4b: a sign typed in the PSA box drops the 5 that waits to save, and a plain number then saves', async () => {
  const view = await shown();
  const before = await saved();
  BOXES.PSA.open(view);
  const input = at('#psa-input');
  focus(input);
  key(input, '5');
  act(() => input.blur());
  await wait(200);
  act(() => input.focus());
  key(input, '<');
  expect(input.value).toBe('5<');
  await wait(700);
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  expect(await saved()).toEqual(before);
  focus(input);
  for (const k of '10001') key(input, k);
  expect(message(input)).toBe('PSA must be at most 10,000 ng/mL');
  input.select();
  paste(input, ' ');
  expect([input.value, message(input)]).toEqual([' ', false]);
  input.select();
  paste(input, ' 5.4 ');
  expect([input.value, message(input)]).toEqual([' 5.4 ', false]);
  focus(input);
  for (const k of '5,2') key(input, k);
  act(() => input.blur());
  await wait(700);
  expect(await saved()).toEqual([...before, '5.2 active'].sort());
});

it('US-02 AC4b: a number that fits only the other unit is asked about; with a sign it is not', async () => {
  await shown();
  page(/^LDL/);
  const input = at('form.md-add input[type=text]');
  for (const [text, asks] of [['40', true], ['<40', false], ['>40', false], ['40<', false], ['-40', false]] as const) {
    focus(input);
    for (const k of text) key(input, k);
    expect([input.value, document.body.textContent!.includes('Is this in mg/dL?')], text).toEqual([text, asks]);
  }
});

it.each<[box: string, text: string, saves: string]>([
  ['table, new cell', '3.1 mmol/L', '3.1 active'],
  ['table, empty cell', '0.9g/l', '0.9 active'],
  ['table, saved cell', '3.1 MMOL / L', '3.1 active'],
  ['table, saved cell of another test', '90 ng/mL', '90 active'],
  ['value page, Add', '3,1 mmol/L', '3.1 active'],
  ['value page, Correct', '3.1 mmol/L', '3.1 active'],
  ['other test\'s page, Correct', '90 ng/mL', '90 active'],
  ['Add a blood test', '90 μg/L', '90 active'],
  ['PSA', '5.4 ng/mL', '5.4 active'],
  ['PSA', '5.4 ug/L', '5.4 active'],
  ['value page, weight', '82 kg', '82 active'],
  ['vitals table, empty cell', '91 cm', '91 active'],
  ['vitals table, saved cell', '82 kg', '82 active'],
  ['value page, blood pressure', '118 mmHg', '118 active'],
  ['vitals table, blood pressure', '118 mm Hg', '118 active'],
  ['supplement dose', '300 mg', '300 mg'],
  ['supplement dose', '300 mg.', '300 mg'],
])('US-02 AC4c: %s reads "%s", the number and its own unit', async (name, text, saves) => {
  for (const route of ['type', 'paste']) {
    const view = await shown();
    expect(await saved()).not.toContain(saves);
    const { open, box } = BOXES[name];
    open(view);
    const input = at(box);
    focus(input);
    if (route === 'paste') paste(input, text); else for (const k of text) key(input, k);
    expect(message(input) || null, `${route} ${input.value}`).toBeNull();
    const dia = at(`${box.replace(/ input.*/, '')} input[aria-label*=iastolic]`);
    if (dia) fireEvent.change(dia, { target: { value: '78' } });
    if (at('.md-correction')) press('.md-correction-actions button', /^Save$/);
    else if (at('form.md-add')) fireEvent.submit(at('form.md-add'));
    else if (at('.alr-add-save')) press('.alr-add-save');
    else key(input, 'Enter');
    await wait(700);
    expect(await saved(), `${route} ${text}`).toContain(saves);
    view.unmount();
    localStorage.clear();
  }
});

// The start's own boxes, before the whole form opens.
it.each([
  ['weightKg', ['less than 80', '80 or less', 'max 80', '<80', '-80', '80 lbs', '80 H'], '82 kg', '82 active'],
  ['heightCm', ['less than 170', '170 or less', 'max 170', '<170', '170 in', '170 H'], '175 cm', '175 cm'],
] as const)('US-02 AC4c: the form\'s %s box keeps words and its saved value, and reads its own unit', async (id, texts, own, saves) => {
  // With a weight on record the focus stays in the height box.
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'si' }, id === 'heightCm' ? [['weight', 80]] : []);
  render(<HealthTool />);
  const input = await waitFor(() => { expect(at('#' + id)).toBeTruthy(); return at('#' + id); });
  const before = await saved();
  const enter = (text: string, route: string) => {
    act(() => input.focus());
    if (route === 'type') { input.select(); fireEvent.input(input, { inputType: 'insertText', data: text[0], target: { value: text[0] } }); for (const k of text.slice(1)) key(input, k); } else { input.select(); paste(input, text); }
  };
  for (const text of texts) for (const route of ['type', 'paste']) {
    enter(text, route);
    expect([input.value, message(input)], `${route} ${text}`).toEqual([text, 'Enter a number']);
    expect(at('[aria-label="Save weight"]')).toBeNull();
    key(input, 'Enter');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    act(() => input.blur());
    await wait(1500);
    expect(await saved(), `${route} ${text}`).toEqual(before);
  }
  enter(own, 'paste');
  expect(message(input)).toBeFalsy();
  act(() => input.blur());
  await wait(1500);
  expect(await saved()).toContain(saves);
});

it('US-02 AC4c: the feet and inches boxes take "5 ft" and "9 in", and refuse words with the saved height kept', async () => {
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'conventional' });
  render(<HealthTool />);
  const [feet, inches] = await waitFor(() => { expect(at('#heightFeet')).toBeTruthy(); return [at('#heightFeet'), at('#heightInches')]; });
  for (const text of ['less than 6', '6 or less', '<6', '5.5', "5'9", '5\n9']) {
    act(() => feet.focus());
    feet.select();
    paste(feet, text);
    expect([feet.value, message(feet)], text).toEqual([text.replace('\n', ' '), 'Enter a number']);
    fireEvent.input(inches, { target: { value: '8' } });
    act(() => feet.blur());
    await wait(1500);
    expect(await saved(), text).toEqual(['178 cm']);
  }
  inches.select();
  paste(inches, 'about 9');
  fireEvent.input(feet, { target: { value: '6' } });
  await wait(1500);
  expect([inches.value, await saved()]).toEqual(['about 9', ['178 cm']]);
  feet.select();
  paste(feet, '5 ft');
  inches.select();
  paste(inches, '9 in');
  expect([feet.value, inches.value, message(feet)]).toEqual(['5', '9', false]);
  await wait(1500);
  expect(await saved()).toEqual(['175.26 cm']);
});

// Text typed key by key in either half of a blood pressure, the other half filled in. [start, selection, keys, what stays]
it.each<[string, [number, number], string, string]>([
  ...['12/8', '1:40', '14 0', '12-8', '12//8', '12 /8', '12 / 8', '12: 8', '9e5', '12/80'].map((text): [string, [number, number], string, string] => ['', [0, 0], text, text]),
  ...['12.8', '12,8', '.8', '128.', '120.0', '12٫8'].map((text): [string, [number, number], string, string] => ['', [0, 0], text, text]), // Brad 2026-12-29
  ['128', [2, 2], '.', '12.8'],
  ['128', [2, 2], '/', '12/8'],
  ['128', [2, 3], '/8', '12/8'],
  ['12', [1, 2], ':40', '1:40'],
  ['12', [0, 2], '/8', '/8'],
  ['120', [1, 1], ' ', '1 20'],
])('US-02 AC4c: a blood pressure half never joins what is typed into it: %j at %j, then %j', async (start, [from, to], keys, stays) => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) for (const half of [0, 1]) {
    const view = await shown();
    const before = await saved();
    BOXES[name].open(view);
    const boxes = [...at(BOXES[name].box).closest('form, .bt-cell-draft')!.querySelectorAll<HTMLInputElement>('input[aria-label*=iastolic], input[aria-label*=ystolic]')];
    expect(boxes).toHaveLength(2);
    fireEvent.change(boxes[1 - half], { target: { value: half ? '150' : '70' } });
    act(() => { boxes[half].blur(); boxes[half].focus(); }); // chosen by hand: a separator is dropped only after a move
    fireEvent.change(boxes[half], { target: { value: start } });
    boxes[half].setSelectionRange(from, to);
    for (const k of keys) key(boxes[half], k);
    key(boxes[half], 'Enter');
    if (at('form.md-add')) fireEvent.submit(at('form.md-add'));
    act(() => boxes[half].blur());
    fireEvent.focusIn(document.body);
    await wait(700);
    expect([boxes[half].value, !!message(boxes[half]), await saved()], `${name} ${half}`).toEqual([stays, true, before]);
    view.unmount();
    localStorage.clear();
  }
}, 30_000);

// Brad 2026-12-29 (US-02 AC20). Before, the mark was dropped and "12.8" saved 128.
it.each([['12.8', 'type'], ['12,8', 'type'], ['.8', 'type'], ['12.8', 'paste'], ['128.', 'paste'], ['.8', 'paste'], ['12,8', 'paste'], ['120.0', 'paste']])('US-02 AC20: "%s" (%s) in a top box with the bottom one empty stays, says why at once and moves no focus; without the mark it saves', async (text, route) => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
    const view = await shown();
    const before = await saved();
    BOXES[name].open(view);
    const sys = at(BOXES[name].box), dia = sys.closest('form, .bt-cell-draft')!.querySelector<HTMLInputElement>('input[aria-label*=iastolic]')!;
    const leave = () => { if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(document.activeElement as HTMLInputElement, 'Enter'); };
    focus(sys);
    if (route === 'paste') paste(sys, text); else for (const [i, k] of [...text].entries()) {
      key(document.activeElement as HTMLInputElement, k);
      if (/[.,]/.test(text.slice(0, i + 1))) expect(message(sys), text.slice(0, i + 1)).toBe('Enter a number');
    }
    await wait(900);
    expect([sys.value, message(sys), document.activeElement === sys]).toEqual([text, 'Enter a number', true]);
    fireEvent.change(dia, { target: { value: '70' } });
    leave();
    await wait(700);
    expect([sys.value, dia.value, await saved()]).toEqual([text, '70', before]);
    act(() => sys.focus());
    fireEvent.change(sys, { target: { value: '128' } });
    leave();
    await wait(700);
    expect(await saved()).toEqual([...before, '128 active', '70 active'].sort());
    view.unmount();
    localStorage.clear();
  }
}, 30_000);

it.each(['128.67', '120,80'])('US-02 AC20: "%s" typed straight through saves nothing at any key, and says why in the bottom box; 120/80 on record stays', async (text) => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
    const view = await shown();
    BOXES[name].open(view);
    const pair = () => { const sys = at(BOXES[name].box); return [sys, sys.closest('form, .bt-cell-draft')!.querySelector<HTMLInputElement>('input[aria-label*=iastolic]')!]; };
    const enter = () => { if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(document.activeElement as HTMLInputElement, 'Enter'); };
    const before = await saved();
    focus(pair()[0]);
    for (const k of text) { key(document.activeElement as HTMLInputElement, k); await wait(20); expect(await saved(), k).toEqual(before); }
    enter();
    await wait(700);
    expect([pair()[0].value, pair()[1].value, message(pair()[1]), await saved()]).toEqual([text.slice(0, 3), text.slice(3), 'Enter a number', before]);
    view.unmount();
    localStorage.clear();
  }
});

it('US-02 AC4c: words typed in the feet box stay refused; a digit after them does not become the feet', async () => {
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'conventional' }, [['weight', 80]]);
  render(<HealthTool />);
  await waitFor(() => expect(at('#heightFeet')).toBeTruthy());
  act(() => at('#heightFeet').focus());
  at('#heightFeet').select();
  for (const k of 'less than 6') key(document.activeElement as HTMLInputElement, k);
  expect([at('#heightFeet').value, message(at('#heightFeet'))]).toEqual(['less than 6', 'Enter a number']);
  act(() => at('#heightFeet').blur());
  await wait(700);
  expect(await saved()).toEqual(['178 cm', '80 active']);
});

it('US-02 AC4c: "120/80" typed straight through saves the pair, and 70 over 78 says why it does not', async () => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
    const view = await shown();
    const before = await saved();
    BOXES[name].open(view);
    const input = at(BOXES[name].box), leave = () => { if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(document.activeElement as HTMLInputElement, 'Enter'); };
    focus(input);
    for (const k of '70 ') key(input, k);
    await wait(900);
    const dia = document.activeElement as HTMLInputElement;
    expect(dia).not.toBe(input);
    for (const k of '78') key(dia, k);
    expect([input.value, message(input)]).toEqual(['70', PRESSURE_ORDER]);
    leave();
    await wait(700);
    expect(await saved()).toEqual(before);
    fireEvent.change(dia, { target: { value: '' } });
    focus(input);
    for (const k of '120/80') key(document.activeElement as HTMLInputElement, k);
    expect([input.value, dia.value]).toEqual(['120', '80']);
    leave();
    await wait(700);
    expect(await saved()).toEqual([...before, '120 active', '80 active'].sort());
    view.unmount();
    localStorage.clear();
  }
});

describe('US-02 AC4c: feet and inches, typed one key at a time with the save in between', () => {
  const open = async () => {
    await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'conventional' }, [['weight', 80]]); // no jump on to an empty weight box
    render(<HealthTool />);
    await waitFor(() => expect(at('#heightInches')).toBeTruthy());
    return [at('#heightFeet'), at('#heightInches')];
  };
  const typeOver = async (input: HTMLInputElement, text: string) => {
    act(() => input.focus());
    input.select();
    for (const k of text) { key(input, k); await wait(1500); }
  };
  it.each(['1x', '9.', '1 0', '9 cm', '10.5'])('inches typed as "%s" put the saved height back', async (text) => {
    const [feet, inches] = await open();
    await typeOver(inches, text);
    expect([feet.value, inches.value, message(inches), await saved()]).toEqual(['5', text, 'Enter a number', ['178 cm', '80 active']]);
  });
  it.each([['12', INCHES_OVER], ['19', INCHES_OVER], ['99', INCHES_OVER], ['11.5', 'Enter a number'], ['12"', 'Enter a number'], ['120', 'Enter a number']])('inches over 11, "%s", stay with a message, typed or pasted, and the saved height stays', async (text, says) => {
    const [feet, inches] = await open();
    await typeOver(inches, text);
    expect([feet.value, inches.value, message(inches), await saved()]).toEqual(['5', text, says, ['178 cm', '80 active']]);
    inches.select();
    paste(inches, '7');
    inches.select();
    paste(inches, text);
    act(() => inches.blur());
    await wait(1500);
    expect([inches.value, message(inches), await saved()]).toEqual([text, says, ['178 cm', '80 active']]);
  });
  it.each([['10', '178 cm'], ['11', '180.34 cm']])('inches typed slowly as "%s" save', async (text, cm) => {
    const [, inches] = await open();
    await typeOver(inches, text);
    expect([inches.value, message(inches), await saved()]).toEqual([text, false, [cm, '80 active']]);
  });
  it('a height saved and left is the one a later refusal keeps; feet typed first go back with the inches', async () => {
    const [feet, inches] = await open();
    await typeOver(inches, '8');
    act(() => inches.blur());
    await typeOver(inches, '1x');
    expect(await saved()).toEqual(['172.72 cm', '80 active']);
    act(() => inches.blur());
    await typeOver(inches, '8');
    await typeOver(feet, '6');
    expect(await saved()).toEqual(['203.2 cm', '80 active']);
    await typeOver(inches, '1x');
    expect([feet.value, inches.value, await saved()]).toEqual(['6', '1x', ['172.72 cm', '80 active']]);
  });
});

it.each<[keys: string, more: string, top: string, bottom: string, saves: boolean]>([
  ['118 mmHg', '80', '118', '80', true],
  ['118mm hg', '80', '118', '80', true],
  ['118 mm', '80', '118', '80', true],
  ['118 x', '80', '118', 'x80', false],
  ['118<', '80', '118', '<80', false],
  ['118/80 mmHg', '', '118', '80', true],
])('US-02 AC4c: "%s" then "%s" typed straight through a blood pressure', async (keys, more, top, bottom, saves) => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
    const view = await shown();
    const before = await saved();
    BOXES[name].open(view);
    const sys = at(BOXES[name].box);
    focus(sys);
    for (const k of keys) key(document.activeElement as HTMLInputElement, k);
    const dia = document.activeElement as HTMLInputElement;
    expect(dia).not.toBe(sys);
    if (/hg$/i.test(keys) && more) expect([dia.value, message(dia)]).toEqual(['', false]);
    for (const k of more) key(dia, k);
    expect([sys.value, dia.value, !!message(dia)], name).toEqual([top, bottom, !saves]);
    if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(dia, 'Enter');
    await wait(700);
    expect(await saved(), name).toEqual(saves ? [...before, `${top} active`, `${bottom} active`].sort() : before);
    view.unmount();
    localStorage.clear();
  }
});

it('US-02 AC4c: "90 mmHg" typed in the bottom box is 90; the unit alone, pasted, stays and is refused', async () => {
  for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
    const view = await shown();
    const before = await saved();
    BOXES[name].open(view);
    const sys = at(BOXES[name].box), dia = [...sys.closest('form, .bt-cell-draft')!.querySelectorAll<HTMLInputElement>('input[aria-label*=iastolic]')][0];
    fireEvent.change(sys, { target: { value: '150' } });
    for (const start of ['', '120']) {
      fireEvent.change(dia, { target: { value: start } });
      act(() => dia.focus());
      dia.select();
      paste(dia, 'mmHg');
      expect([dia.value, !!message(dia)], `${name} over ${start}`).toEqual(['mmHg', true]);
    }
    if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(dia, 'Enter');
    await wait(700);
    expect(await saved(), name).toEqual(before);
    fireEvent.change(dia, { target: { value: '' } });
    act(() => dia.focus());
    for (const k of '90 mmHg') key(dia, k);
    expect([dia.value, message(dia)]).toEqual(['90', false]);
    if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(dia, 'Enter');
    await wait(700);
    expect(await saved(), name).toEqual([...before, '150 active', '90 active'].sort());
    view.unmount();
    localStorage.clear();
  }
});

describe('US-02 AC4c: what is typed between two numbers, once the focus has moved on by itself', () => {
  const FEET = ['#heightFeet', '#heightInches', '#weightKg'], CM = ['#heightCm', '#weightKg'];
  /** Types from the first box into whichever box has the focus, as a person does; "~" is a pause. */
  const typeOn = async (first: string, text: string, select = true) => {
    await waitFor(() => expect(at(first)).toBeTruthy());
    act(() => at(first).focus());
    if (select) at(first).select(); else at(first).setSelectionRange(9, 9);
    for (const k of text) {
      if (k === '~') { await wait(900); continue; }
      key(document.activeElement as HTMLInputElement, k);
      await wait(25);
    }
    await wait(900);
  };
  const start = async (unitSystem: 'si' | 'conventional', weight = false) => {
    await seedGuest({ sex: 'male', unitSystem }, weight ? [['weight', 80]] : []);
    return render(<HealthTool />);
  };
  const messages = (boxes: string[]) => boxes.map(b => at(b) && message(at(b))).filter(Boolean);
  const left = async () => { act(() => (document.activeElement as HTMLElement).blur()); await wait(1500); return saved(); };

  /** A key in the order Chromium's input method sent it: shown in the box, then committed `late` ms after into whatever has the focus, or never. */
  const compose = async (k: string, late: number | null) => {
    const box = document.activeElement as HTMLInputElement, held = box.value.slice(0, box.selectionStart!) + k + box.value.slice(box.selectionEnd!);
    const send = (to: HTMLInputElement, inputType: string) => {
      if (!fireEvent(to, new InputEvent('beforeinput', { inputType, data: k, bubbles: true, cancelable: true }))) return;
      if (inputType === 'insertText') key(to, k); else fireEvent.input(to, { inputType, data: k, isComposing: true, target: { value: held } });
    };
    fireEvent.compositionStart(box);
    send(box, 'insertCompositionText');
    const kept = document.activeElement === box && box.value === held;
    if (!kept || late === null) fireEvent.compositionEnd(box, { data: k });
    await wait(late ?? 0);
    if (late !== null && kept) { send(box, 'insertCompositionText'); fireEvent.compositionEnd(box, { data: k }); }
    if (late !== null && !kept) send(document.activeElement as HTMLInputElement, 'insertText');
    await wait(25);
  };
  it.each([
    ['#heightFeet', '510', '177.8 cm'], ['#heightFeet', "5'10", '177.8 cm'], ['#heightFeet', '5 10', '177.8 cm'], ['#heightFeet', '55', '165.1 cm'], ['#heightCm', '17880', '80 active'],
    ['value page, blood pressure', '11880', '80 active'], ['vitals table, blood pressure', '120/80', '80 active'],
  ])('a composing keyboard: in %s, %s puts no digit in twice and loses none', async (name, text, saves) => {
    for (const late of [0, 40, 300, null]) {
      const view = name.startsWith('#') ? await start(name === '#heightCm' ? 'si' : 'conventional') : await shown();
      if (!name.startsWith('#')) BOXES[name].open(view);
      const first = name.startsWith('#') ? name : BOXES[name].box;
      await waitFor(() => expect(at(first)).toBeTruthy());
      act(() => at(first).focus());
      for (const k of text) await compose(k, late);
      const last = document.activeElement as HTMLInputElement;
      if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else if (!name.startsWith('#')) key(last, 'Enter');
      expect(await left(), `${late}`).toContain(saves);
      view.unmount();
      localStorage.clear();
    }
  });

  it('a composing keyboard: only the late commit is refused, never the next key, the same digit or an ordinary keyboard', async () => {
    const plain = async (k: string) => {
      const box = document.activeElement as HTMLInputElement;
      if (fireEvent(box, new InputEvent('beforeinput', { inputType: 'insertText', data: k, bubbles: true, cancelable: true }))) key(box, k);
      await wait(25);
    };
    for (const [first, unit, composes, keys, saves] of [['#heightCm', 'si', '178', '80', '80 active'], ['#heightFeet', 'conventional', '', '55', '165.1 cm'], ['#heightFeet', 'conventional', '5', '10', '177.8 cm']] as const) {
      const view = await start(unit);
      await waitFor(() => expect(at(first)).toBeTruthy());
      act(() => at(first).focus());
      for (const k of composes) await compose(k, composes === '5' ? null : 0);
      for (const k of keys) await plain(k);
      expect(await left(), keys).toContain(saves);
      view.unmount();
      localStorage.clear();
    }
  });

  it.each([
    ['a real key', '165.1 cm'], ['leaving the box', '165.1 cm'], ['the keydown 229 of a late commit', '152.4 cm'],
  ])('a composing keyboard that never commits its 5, then %s and a 5: %s', async (how, saves) => {
    await start('conventional');
    await waitFor(() => expect(at(FEET[0])).toBeTruthy());
    act(() => at(FEET[0]).focus());
    await compose('5', null);
    const inches = at(FEET[1]);
    if (how === 'leaving the box') { act(() => inches.blur()); act(() => inches.focus()); } else fireEvent.keyDown(inches, how === 'a real key' ? { key: '5' } : { key: 'Unidentified', keyCode: 229 });
    if (fireEvent(inches, new InputEvent('beforeinput', { inputType: 'insertText', data: '5', bubbles: true, cancelable: true }))) key(inches, '5');
    expect(await left()).toContain(saves);
  });

  it('a composing keyboard: "\'1", kept in one piece, waits for its second digit', async () => {
    await start('conventional');
    await typeOn(FEET[0], '5');
    for (const text of ["'", "'1"]) fireEvent.input(at(FEET[1]), { inputType: 'insertCompositionText', data: text, isComposing: true, target: { value: text } });
    await wait(150);
    expect(document.activeElement!.id).toBe('heightInches');
    fireEvent.input(at(FEET[1]), { inputType: 'insertCompositionText', data: "'10", isComposing: true, target: { value: "'10" } });
    expect(await left()).toContain('177.8 cm');
  });

  it.each([
    "5'10", "5'10\"", "5' 10\"", "5'10''", '5\u201910\u201d', '5\u203210\u2033', '5 10', '5-10', '5.10', '5,10', '5/10', '5ft10', '5ft 10in', '5 ft 10 in', '5 feet 10 inches', '5 foot 10', '5ft. 10in.', "5~'~10",
  ])('a height typed as %s from the feet box is 5 ft 10 in, with and without a weight on record', async (text) => {
    for (const weight of [false, true]) {
      const view = await start('conventional', weight);
      await typeOn(FEET[0], text);
      expect([at(FEET[0]).value, at(FEET[1]).value.slice(0, 2), at(FEET[2]).value, messages(FEET)], `${text} ${weight}`).toEqual(['5', '10', weight ? '176' : '', []]);
      expect(await left()).toContain('177.8 cm');
      view.unmount();
      localStorage.clear();
    }
  });

  it.each([
    ["6'1", '1', '185.42 cm'], ['6 ft 1', '1', '185.42 cm'], ['61', '1', '185.42 cm'], ["6'10", '10', '208.28 cm'], ["6'", '', '182.88 cm'], ['6 ft', '', '182.88 cm'],
  ])('%s typed over a saved 5 ft 10 or 5 ft 8 is the height typed', async (text, inches, cm) => {
    for (const heightCm of [177.8, 172.72]) {
      await seedGuest({ sex: 'male', heightCm, unitSystem: 'conventional' }, [['weight', 80]]);
      const view = render(<HealthTool />);
      await typeOn(FEET[0], text);
      expect([at(FEET[0]).value, at(FEET[1]).value, messages(FEET)]).toEqual(['6', inches, []]);
      expect((await left()).map(row => row.replace(/(\.\d\d)0{6,}\d+/, '$1'))).toContain(cm);
      view.unmount();
      localStorage.clear();
    }
  });

  const over5ft10 = async () => {
    await seedGuest({ sex: 'male', heightCm: 177.8, unitSystem: 'conventional' }, [['weight', 80]]);
    return render(<HealthTool />);
  };
  it.each([
    ["5'6", '6', '167.64'], ['56', '6', '167.64'], ['5 ft 5', '5', '165.1'], ['511', '11', '180.34'], ["5'10", '10', '177.8'], ['5', '10', '177.8'], ["5'", '', '152.4'], ["6'1", '1', '185.42'],
  ])('%s typed over a saved 5 ft 10, is the height typed', async (text, inches, cm) => {
    await over5ft10();
    await typeOn(FEET[0], text);
    expect([at(FEET[0]).value, at(FEET[1]).value, document.activeElement!.id, messages(FEET)]).toEqual([text[0], inches, 'heightInches', []]);
    expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(+cm, 5);
  });

  it('a 5 pasted over the 5 of 5 ft 10 goes on to the inches too', async () => {
    await over5ft10();
    await waitFor(() => expect(at(FEET[0])).toBeTruthy());
    act(() => at(FEET[0]).focus());
    at(FEET[0]).select();
    paste(at(FEET[0]), '5');
    key(document.activeElement as HTMLInputElement, '6');
    expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(167.64, 5);
  });

  it.each([['6', '185.42'], ['5', '154.94']])('%s, Tab, 1 over a saved 5 ft 10: the first Tab stays on the inches the focus is already in', async (feet, cm) => {
    await over5ft10();
    const tab = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey }); // false: the page stopped it
    await typeOn(FEET[0], feet);
    expect([tab(true), tab(), tab()]).toEqual([true, false, true]);
    key(document.activeElement as HTMLInputElement, '1');
    expect(tab()).toBe(true);
    expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(+cm, 5);
  });

  it('5, Tab, 6 with no height on record is 5 ft 6: the first Tab stays on the empty inches, the next one leaves', async () => {
    await start('conventional');
    const tab = () => fireEvent.keyDown(document.activeElement!, { key: 'Tab' }); // false: the page stopped it
    await typeOn(FEET[0], '5');
    expect([tab(), tab()]).toEqual([false, true]);
    key(document.activeElement as HTMLInputElement, '6');
    expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(167.64, 5);
  });

  it.each([
    ['5', '10'], ['5 ft pasted', '10'], ["5'10", '10'], ["5'~1~0", '10'], ['6, then back to 5', '10'], ["5'11", '11'],
  ])('%s over 179 cm, shown as 5 ft 10: the height it shows stays 179, another is saved', async (text, inches) => {
    await seedGuest({ sex: 'male', heightCm: 179, unitSystem: 'conventional' }, [['weight', 80]]);
    render(<HealthTool />);
    await waitFor(() => expect(at(FEET[0])).toBeTruthy());
    const before = JSON.stringify({ ...localStorage });
    if (text.endsWith('pasted')) { act(() => at(FEET[0]).focus()); at(FEET[0]).select(); paste(at(FEET[0]), '5 ft'); } else await typeOn(FEET[0], text[0] === '6' ? '6' : text);
    if (text[0] === '6') { act(() => at(FEET[0]).focus()); at(FEET[0]).select(); key(at(FEET[0]), '5'); }
    expect([at(FEET[0]).value, at(FEET[1]).value, document.activeElement!.id]).toEqual(['5', inches, 'heightInches']);
    expect(await left()).toContain(inches === '11' ? '180.34 cm' : '179 cm');
    if (text === '5') expect(JSON.stringify({ ...localStorage }), 'nothing is written').toBe(before);
  });

  it.each(['less than 6', '<6', 'l6', ' 6', '6', "5'6"])('"%s" typed beside the 5 of a saved 5 ft 10 is refused, and the saved height stays', async (text) => {
    await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'conventional' }, [['weight', 80]]);
    render(<HealthTool />);
    await typeOn(FEET[0], text, false);
    expect([at(FEET[0]).value, message(at(FEET[0])), await left()]).toEqual([`5${text}`, 'Enter a number', ['178 cm', '80 active']]);
  });

  it.each([['5 ', '10'], ['5-', '10'], ['5/', '10'], ['5f', '10'], ['5e', '10'], ['5o', '10'], ['5t', '10'], ['5 ft', ''], ["5'", '']])('"%s" typed over 179 cm: only a feet mark empties the inches', async (text, inches) => {
    await seedGuest({ sex: 'male', heightCm: 179, unitSystem: 'conventional' }, [['weight', 80]]);
    render(<HealthTool />);
    await typeOn(FEET[0], text);
    expect([at(FEET[1]).value, await left()]).toEqual([inches, [inches ? '179 cm' : '152.4 cm', '80 active'].sort()]);
  });

  it.each([['178', '178 cm'], ['.', '177.8 cm'], ['178.4~<', '178 cm'], [' ', '177.8 cm']])('"%s" typed in the cm box that shows 177.8 as 178 leaves %s', async (text, cm) => {
    await seedGuest({ sex: 'male', heightCm: 177.8, unitSystem: 'si' }, [['weight', 80]]);
    render(<HealthTool />);
    await typeOn(CM[0], text.replace('~<', ''), text !== '.');
    if (text.endsWith('<')) fireEvent.input(at(CM[0]), { inputType: 'deleteContentBackward', target: { value: '178' } });
    expect(await left()).toEqual([cm, '80 active']);
  });

  it.each(['4', '5', '6', '5 '])('"%s", Backspace over a saved 5 ft 10 is back in the feet: nothing is saved', async (text) => {
    await over5ft10();
    await typeOn(FEET[0], text);
    fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
    expect(document.activeElement).toBe(at(FEET[0]));
    fireEvent.input(at(FEET[0]), { inputType: 'deleteContentBackward', target: { value: '' } });
    expect([at(FEET[1]).value, message(at(FEET[0])), await left()]).toEqual(['10', 'Enter a number', ['177.8 cm', '80 active']]);
  });

  it.each([["5'", '10', '179 cm'], ["6'", '10', '208.28 cm'], ['5 ft', '10', '179 cm'], ["5'<6", '6', '167.64 cm'], ["5'<'", '', '152.4 cm'], ["5'< ", '10', '179 cm'], ["5'1<", '', '152.4 cm']])('%s, then Backspace or undo, over 179 cm shown as 5 ft 10: only a number typed after the mark empties the inches for good', async (text, inches, cm) => {
    for (const undo of [{ key: 'Backspace' }, { key: 'z', metaKey: true }, { key: 'Z', ctrlKey: true }]) {
      if (undo.key !== 'Backspace' && text === "5'1<") continue; // the next test
      await seedGuest({ sex: 'male', heightCm: 179, unitSystem: 'conventional' }, [['weight', 80]]);
      const view = render(<HealthTool />);
      const [first, then = ''] = text.split('<');
      await typeOn(FEET[0], first);
      const box = document.activeElement as HTMLInputElement;
      if (fireEvent.keyDown(box, undo) && box.value) fireEvent.input(box, { inputType: 'deleteContentBackward', target: { value: box.value.slice(0, -1) } });
      expect(document.activeElement).toBe(at(FEET[1]));
      for (const k of then) key(box, k);
      expect([at(FEET[0]).value, at(FEET[1]).value, (await left()).map(row => row.replace(/(\.\d\d)\d+/, '$1'))]).toEqual([text[0], inches, [cm, '80 active']]);
      view.unmount();
      localStorage.clear();
    }
  });

  it.each([["5'6", true, '10', '177.8 cm'], ["5'1", true, '10', '177.8 cm'], ["5'6", false, '', '152.4 cm']])('%s over a saved 5 ft 10, taken back (undo: %s)', async (text, undo, inches, cm) => {
    await over5ft10();
    await typeOn(FEET[0], text);
    const box = document.activeElement as HTMLInputElement;
    if (fireEvent.keyDown(box, undo ? { key: 'z', ctrlKey: true } : { key: 'Backspace' })) fireEvent.input(box, { inputType: 'deleteContentBackward', target: { value: '' } });
    expect([at(FEET[1]).value, await left()]).toEqual([inches, [cm, '80 active']]);
  });

  it.each<['si' | 'conventional', string, string, number, string, number]>([
    ['conventional', FEET[0], '6', 1, "5'8", 172.72], ['conventional', FEET[0], "5'7", 1, '8', 172.72], ['si', '#heightCm', '176', 1, '8', 178], ['si', '#heightCm', '176 ', 2, '8', 178], ['conventional', FEET[0], "6'", 2, "5'8", 172.72],
  ])('%s: a slip taken back behind the move to an empty box (%s "%s", %d times Backspace, "%s")', async (units, first, wrong, times, rest, cm) => {
    await start(units);
    await typeOn(first, wrong);
    for (; times > 0; times--) {
      fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
      const box = document.activeElement as HTMLInputElement;
      if (box.value) fireEvent.input(box, { target: { value: box.value.slice(0, -1) }, inputType: 'deleteContentBackward' });
    }
    for (const k of rest) { key(document.activeElement as HTMLInputElement, k); await wait(25); }
    expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(cm, 5);
  });

  it.each<['si' | 'conventional', string, string, string[]]>([['si', '178', '#heightCm', ['178195', '17819', '178']], ['conventional', "5'10", FEET[1], ['109', '10']], ['conventional', '5', FEET[0], ['59', '5']]])('%s: digits typed beside the last ones of %s and taken back do not move the focus, so 83 typed on is no weight', async (units, text, box, values) => {
    await start(units);
    await typeOn(units === 'si' ? box : FEET[0], text);
    act(() => at(box).focus());
    values.forEach((value, i) => fireEvent.input(at(box), { inputType: i > 0 ? 'deleteContentBackward' : 'insertText', target: { value } }));
    await wait(900);
    expect(document.activeElement).toBe(at(box));
    at(box).setSelectionRange(9, 9);
    for (const k of '83') key(document.activeElement as HTMLInputElement, k);
    expect((await left()).filter(row => row.endsWith(' active'))).toEqual([]);
  });

  it('a mark typed beside a saved top number and taken back leaves the focus there, with the bottom one filled', async () => {
    const view = await shown();
    BOXES['value page, blood pressure'].open(view);
    const sys = at(BOXES['value page, blood pressure'].box), dia = sys.closest('form')!.querySelector<HTMLInputElement>('input[aria-label*=iastolic]')!;
    fireEvent.change(dia, { target: { value: '80' } });
    act(() => sys.focus());
    for (const value of ['120', '120.', '120']) fireEvent.input(sys, { target: { value } });
    await wait(900);
    expect([document.activeElement, sys.value, dia.value]).toEqual([sys, '120', '80']);
  });

  it('4, undo over a saved 5 ft 10 is left to the browser; 5\', Backspace twice goes back to the feet', async () => {
    const view = await over5ft10();
    await typeOn(FEET[0], '4');
    expect(fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true })).toBe(true);
    view.unmount();
    localStorage.clear();
    await over5ft10();
    await typeOn(FEET[0], "5'");
    for (let i = 0; i < 2; i++) fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
    expect(document.activeElement).toBe(at(FEET[0]));
  });

  it("5', Backspace with no weight on record: the 1 that comes back does not move the focus on to the weight", async () => {
    await start('conventional');
    await typeOn(FEET[0], "5'1");
    await typeOn(FEET[0], "5'");
    fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
    await wait(900);
    expect([at(FEET[1]).value, document.activeElement]).toEqual(['1', at(FEET[1])]);
  });

  it('feet deleted with an inch left and no height on record: the message shows', async () => {
    await start('conventional', true); // with a weight, so the focus stays in the pair
    await typeOn(FEET[0], "5'1");
    act(() => at(FEET[0]).focus());
    fireEvent.input(at(FEET[0]), { inputType: 'deleteContentBackward', target: { value: '' } });
    expect([at(FEET[1]).value, message(at(FEET[0]))]).toEqual(['1', 'Enter a number']);
  });

  it('a space typed over the inches of a saved 5 ft 10 is refused, not read as 0', async () => {
    await over5ft10();
    await typeOn(FEET[1], ' ');
    expect([message(at(FEET[1])), await left()]).toEqual(['Enter a number', ['177.8 cm', '80 active']]);
  });

  it('words deleted again from beside the 5 leave the focus in the feet', async () => {
    await over5ft10();
    await typeOn(FEET[0], 'x', false);
    fireEvent.input(at(FEET[0]), { inputType: 'deleteContentBackward', target: { value: '5' } });
    expect([document.activeElement!.id, await left()]).toEqual(['heightFeet', ['177.8 cm', '80 active']]);
  });

  it.each(['"', '”', '“', '″', "''", '’’', '‘‘', '′′'])('%s behind 9, 1 and 10 typed in the inches is read as inches, and 5 ft 10 with it moves on', async (mark) => {
    for (const [inches, cm] of [['9', '175.26'], ['1', '154.94'], ['10', '177.8']]) {
      await seedGuest({ sex: 'male', heightCm: 160, unitSystem: 'conventional' }, [['weight', 80]]);
      const view = render(<HealthTool />);
      await typeOn(FEET[0], `5‘${inches}${mark}`);
      expect(messages(FEET), inches).toEqual([]);
      expect(parseFloat((await left()).find(row => row.endsWith(' cm'))!)).toBeCloseTo(+cm, 5);
      view.unmount();
      localStorage.clear();
    }
  });

  // The maintainer, 2026-12-29: a number with only an inch mark is inches, so the feet box refuses it and converts nothing.
  it.each(['61"', '61”', '61“', '61″', "61''", '61’’', '61′′', '61 in', '61 inch', '61 inches', '6"', '6”', '9“', "6''", '6 "', '6 in'])('%s put into the feet box in one piece is refused, empty or over a saved 5 ft 10', async (text) => {
    for (const filled of [false, true]) for (const route of ['paste', 'word']) {
      const view = filled ? await over5ft10() : await start('conventional');
      await waitFor(() => expect(at(FEET[0])).toBeTruthy());
      const before = await saved();
      act(() => at(FEET[0]).focus());
      at(FEET[0]).select();
      if (route === 'paste') paste(at(FEET[0]), text); else fireEvent.input(at(FEET[0]), { inputType: 'insertText', data: text, target: { value: text } });
      expect([at(FEET[0]).value, message(at(FEET[0])), document.activeElement!.id], route).toEqual([text, 'Enter a number', 'heightFeet']);
      expect(await left(), route).toEqual(before);
      view.unmount();
      localStorage.clear();
    }
  });

  it.each([["6'", '6'], ['6 ft', '6'], ['6', '6']])('%s pasted into the feet box is still 6 feet', async (text, feet) => {
    await over5ft10();
    act(() => at(FEET[0]).focus());
    at(FEET[0]).select();
    paste(at(FEET[0]), text);
    expect([at(FEET[0]).value, messages(FEET)]).toEqual([feet, []]);
  });

  it('5 ft 12 typed with no height on record saves nothing and stays on the inches', async () => {
    await start('conventional');
    await typeOn(FEET[0], "5'12");
    expect([at(FEET[1]).value, document.activeElement!.id, messages(FEET)]).toEqual(['12', 'heightInches', [INCHES_OVER, INCHES_OVER]]);
    expect(await left()).not.toContain('182.88 cm');
  });

  it('6 alone keeps the saved inches; "6x" is refused and the saved height comes back', async () => {
    await seedGuest({ sex: 'male', heightCm: 177.8, unitSystem: 'conventional' }, [['weight', 80]]);
    render(<HealthTool />);
    await typeOn(FEET[0], '6');
    expect(at(FEET[1]).value).toBe('10');
    expect(await left()).toContain('208.28 cm');
    await typeOn(FEET[0], '5x');
    expect([at(FEET[1]).value, messages(FEET).length > 0]).toEqual(['x', true]);
    expect(await left()).toContain('208.28 cm');
  });

  it('a cm height pasted over refused text leaves no typed text behind', async () => {
    await start('si');
    await typeOn(CM[0], '17x');
    at(CM[0]).focus();
    at(CM[0]).select();
    paste(at(CM[0]), '178');
    expect(document.activeElement!.id).toBe('weightKg');
    press('.basic-info-units [data-unit-control=all]');
    press('.basic-info-units [data-unit-control=all]');
    expect([at(CM[0]).value, messages(CM)]).toEqual(['178', []]);
  });

  it('keys that come at once, before the page has drawn, still land in the right box', async () => {
    await start('si');
    await waitFor(() => expect(at(CM[0])).toBeTruthy());
    act(() => at(CM[0]).focus());
    for (const k of '178cm') { key(document.activeElement as HTMLInputElement, k); await Promise.resolve(); }
    expect([at(CM[0]).value, at(CM[1]).value, messages(CM)]).toEqual(['178', '', []]);
  });

  it.each([["5'9\"", '175.26 cm'], ['5 ft 9 in', '175.26 cm'], ["5'1\"", '154.94 cm'], ["6'", '182.88 cm']])('%s is read whole with a weight on record, where the focus stays in the inches', async (text, cm) => {
    await start('conventional', true);
    await typeOn(FEET[0], text);
    expect(messages(FEET)).toEqual([]);
    expect(await left()).toContain(cm);
  });

  it.each([
    ['conventional', "5'10 180", '177.8 cm', '180'], ['conventional', '5 ft 10 in 180 lbs', '177.8 cm', '180 lbs'],
    ['si', '178 cm', '178 cm', ''], ['si', '178 cm 80', '178 cm', '80'], ['si', '178/80', '178 cm', '80'], ['si', '178 cm 80 kg', '178 cm', '80 kg'], ['si', '178 cm, 80 kg', '178 cm', '80 kg'], ['si', '178cm.', '178 cm', ''], ['conventional', '5 ft 10 in, 180', '177.8 cm', '180'],
  ] as const)('%s: "%s" typed straight on gives the height, and a weight only from its own number', async (unit, text, cm, weight) => {
    await start(unit);
    const boxes = unit === 'si' ? CM : FEET;
    await typeOn(boxes[0], text);
    expect([at('#weightKg').value, messages(boxes)]).toEqual([weight, []]);
    expect(await left()).toContain(cm);
  });

  it.each([['182,5', ',5'], ['182,75', ',75'], ['182 ,75', ',75'], ['182.75', '.75'], ['178, 80', ', 80'], ['178 H', 'H'], ['178<80', '<80'], ['178 in', 'in']])('"%s": what is no separator and no unit of the cm box stays in the weight box as "%s", refused', async (text, stays) => {
    await start('si');
    await typeOn(CM[0], text);
    expect([at(CM[1]).value, !!message(at(CM[1]))]).toEqual([stays, true]);
    expect((await left()).filter(row => /active/.test(row))).toEqual([]);
  });

  it('nothing is dropped after the box is left, in a box that holds text, or from a paste', async () => {
    await start('si');
    await typeOn(CM[0], '178');
    act(() => at(CM[1]).blur());
    act(() => at(CM[1]).focus());
    for (const k of '-80') key(at(CM[1]), k);
    expect(at(CM[1]).value).toBe('-80');
    fireEvent.change(at(CM[1]), { target: { value: '' } });
    await typeOn(CM[0], '179');
    paste(at(CM[1]), '-80');
    expect([at(CM[1]).value, message(at(CM[1]))]).toEqual(['-80', 'Enter a number']);
  });

  it.each([
    ['90/~60', '90', '60'], ['90/60', '90', '60'], ['90-60', '90', '60'], ['90~/60', '90', '60'], ['95 mmHg 65', '95', '65'], ['120-80', '120', '80'], ['120 - 80', '120', '80'], ['120\u201380', '120', '80'],
    ['120 80', '120', '80'], ['120 / 80', '120', '80'], ['120 mmHg / 80 mmHg', '120', '80'], ['12/8', '12/8', ''], ['12/~8', '12/8', ''], ['1:40', '1:40', ''], ['12 - 8', '12 - 8', ''], ['90x', '90x', ''],
  ])('a pressure typed as "%s" leaves "%s" and "%s"', async (text, top, bottom) => {
    for (const name of ['value page, blood pressure', 'vitals table, blood pressure']) {
      const view = await shown();
      const before = await saved();
      BOXES[name].open(view);
      const sys = at(BOXES[name].box), dia = sys.closest('form, .bt-cell-draft')!.querySelector<HTMLInputElement>('input[aria-label*=iastolic]')!;
      await typeOn(BOXES[name].box, text);
      expect([sys.value, dia.value, !!message(sys), !!message(dia)], name).toEqual([top, bottom, !bottom, false]);
      if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(dia, 'Enter');
      await wait(700);
      expect(await saved(), name).toEqual(bottom ? [...before, `${top} active`, `${bottom} active`].sort() : before);
      view.unmount();
      localStorage.clear();
    }
  }, 20_000);
});

it.each([
  ['#weightKg', '175 lbs', 'si', '79.38 active'], ['#weightKg', '80 kg', 'conventional', '80 active'],
] as const)('US-02 AC4c: %s with "%s" is refused, then read and saved once the units are its own', async (box, text, unitSystem, saves) => {
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem });
  render(<HealthTool />);
  await waitFor(() => expect(at(box)).toBeTruthy());
  act(() => at(box).focus());
  paste(at(box), text);
  act(() => at(box).blur());
  expect(message(at(box))).toBe('Enter a number');
  press('.basic-info-units [data-unit-control=all]');
  await wait(1500);
  expect(at(box) && message(at(box))).toBeFalsy();
  expect((await saved()).map(row => row.replace(/^79\.37\d*/, '79.38'))).toContain(saves);
  press('.basic-info-units [data-unit-control=all]'); // and back: the number, never the text
  await wait(300);
  expect([at(box).value, message(at(box))]).toEqual([unitSystem === 'si' ? '79.4' : '176', false]);
});

// Spellings and units a box does not take. None may leave its number behind.
it.each<[box: string, texts: string[]]>([
  ['supplement dose', ['300 milligrams', '300 milligram', '300 mcg', '300 g', '0.3 grams', '300mg/day']],
  ['vitals table, new cell', ['180 lbs', '180#', '180 pounds', '80-kg', '80 kg approx', '80 st']],
  ['value page, weight', ['180 lbs', '180#', '80-kg', '80 kg approx']],
  ['vitals table, empty cell', ['36 in', '36"', "36''", '36 inches', '0.9 m', '900 mm', '90 centi']],
  ['value page, Add', ['130 mg/dL', '3.1 mmol', '3.1 mmols/L', '3.1 millimoles']],
  ['value page, blood pressure', ['16 kPa', '120 mercury', '120 mm mercury']],
])('US-02 AC4c: %s keeps a spelling it does not know, says so, and saves nothing', async (name, texts) => {
  await shown();
  const before = await saved(), { open, box } = BOXES[name];
  for (const text of texts) for (const route of ['type', 'paste']) {
    open(null!);
    const input = at(box);
    focus(input);
    if (route === 'paste') paste(input, text); else for (const k of text) key(document.activeElement as HTMLInputElement, k);
    const top = /pressure/.test(name) && route === 'type' && text.startsWith('120'); // the words land in the bottom box
    const shows = top ? document.activeElement as HTMLInputElement : input;
    expect([!!message(shows), top || input.value === text], `${route} ${text}`).toEqual([true, true]);
    if (at('form.md-add')) fireEvent.submit(at('form.md-add')); else key(input, 'Enter');
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    act(() => (document.activeElement as HTMLElement).blur());
    fireEvent.focusIn(document.body);
    await wait(900);
    if (top) fireEvent.change(shows, { target: { value: '' } });
    expect(await saved(), `${route} ${text}`).toEqual(before);
  }
}, 60_000);

it.each<['si' | 'conventional', string, string[]]>([
  ['si', '#weightKg', ['180#', '180 pounds', '80-kg', '80 st', '80 kg approx']],
  ['conventional', '#weightKg', ['80 kg', '80 kilos', '180-lbs', '12 st']],
  ['si', '#heightCm', ['70 in', '70"', '178 centi', '1.78 m', '178 mm']],
  ['conventional', '#heightInches', ['9 cm', "9'", '9 ft', '9 in tall']],
])('US-02 AC4c: in %s, %s refuses other spellings and keeps the record', async (unitSystem, box, texts) => {
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem }, box !== '#weightKg' ? [['weight', 80]] : []);
  render(<HealthTool />);
  await waitFor(() => expect(at(box)).toBeTruthy());
  const before = await saved();
  for (const text of texts) for (const route of ['type', 'paste']) {
    const input = at(box);
    act(() => input.focus());
    input.select();
    if (route === 'paste') paste(input, text); else for (const k of text) key(document.activeElement as HTMLInputElement, k);
    expect([input.value, !!message(input)], `${route} ${text}`).toEqual([text, true]);
    await wait(900);
    act(() => input.blur());
    await wait(1200);
    expect(await saved(), `${route} ${text}`).toEqual(before);
  }
}, 60_000);

it.each(['-', '<', '~'])('US-06 AC26, US-02 AC4c: a %s put in front of a dose just typed brings the dose before it back', async (sign) => {
  await shown();
  const dose = at('.supplement-dose');
  act(() => dose.focus());
  dose.select();
  key(dose, '5');
  await wait(900);
  expect(await saved()).toContain('5 mg');
  dose.setSelectionRange(0, 0);
  key(dose, sign);
  await wait(900);
  expect([dose.value, message(dose), await saved()]).toEqual([`${sign}5`, SUPPLEMENT_DOSE_REFUSED, expect.arrayContaining(['200 mg'])]);
});
