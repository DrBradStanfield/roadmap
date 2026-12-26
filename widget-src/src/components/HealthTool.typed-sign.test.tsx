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
  if (k !== 'Enter') fireEvent.input(input, { inputType: 'insertText', data: k, target: { value: input.value.slice(0, from) + k + input.value.slice(to) } });
}
function drop(input: HTMLInputElement, text: string) {
  const event = createEvent.drop(input, { dataTransfer: { getData: () => text } });
  if (fireEvent(input, event)) fireEvent.input(input, { inputType: 'insertFromDrop', data: null, target: { value: text } });
}
function paste(input: HTMLInputElement, text: string) {
  const event = createEvent.paste(input, { clipboardData: { getData: () => text } });
  if (fireEvent(input, event)) fireEvent.input(input, { inputType: 'insertFromPaste', data: text, target: { value: text } });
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
  // Emptying the dose box first is itself an answer: no dose.
  const before = (await saved()).map(row => (name === 'supplement dose' ? row.replace('200 mg', 'null mg') : row)).sort();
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
  expect((await saved()).sort()).toEqual(before);
}, 60_000);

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
  await seedGuest({ sex: 'male', heightCm: 178, unitSystem: 'si' });
  render(<HealthTool />);
  const input = await waitFor(() => { expect(at('#' + id)).toBeTruthy(); return at('#' + id); });
  const before = await saved();
  const enter = (text: string, route: string) => {
    act(() => input.focus());
    if (route === 'type') { input.select(); fireEvent.input(input, { inputType: 'insertText', data: text[0], target: { value: text[0] } }); for (const k of text.slice(1)) key(input, k); } else paste(input, text);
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
    act(() => boxes[half].focus());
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

it('US-02 AC4c: "120/80" typed straight through saves the pair, and "70 " over 78 says why it does not', async () => {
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
    expect([input.value, message(input)]).toEqual(['70 ', PRESSURE_ORDER]);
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
  it.each(['1x', '9.', '1 '])('inches typed as "%s" put the saved height back', async (text) => {
    const [feet, inches] = await open();
    await typeOver(inches, text);
    expect([feet.value, inches.value, message(inches), await saved()]).toEqual(['5', text, 'Enter a number', ['178 cm', '80 active']]);
  });
  it.each([['10', '177.8 cm'], ['11', '180.34 cm']])('inches typed slowly as "%s" save', async (text, cm) => {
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
  ['118 mm', '80', '118', 'mm80', false],
  ['118 H', '80', '118', 'H80', false],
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
