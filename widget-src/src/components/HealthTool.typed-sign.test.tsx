// @vitest-environment jsdom
/**
 * US-02 AC4b, AC4c: text with a sign ("<5") or words ("less than 0.1"), typed or pasted, stays in the box with its
 * message, and no route saves it. A number followed only by the box's own unit ("5.2 mmol/L") saves that number.
 */
import { expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import { NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';
import { SUPPLEMENT_DOSE_REFUSED } from '@roadmap/health-core/supplement-dose';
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
  if (k !== 'Enter') fireEvent.input(input, { inputType: 'insertText', data: k, target: { value: input.value + k } });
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
  : input.getAttribute('aria-invalid') === 'true' && document.getElementById(input.getAttribute('aria-describedby')!)?.textContent;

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
