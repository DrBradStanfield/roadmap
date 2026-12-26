// @vitest-environment jsdom
/** US-02 AC4b: a blood test result typed with a sign ("<5") stays in the box with its message, and no route saves it. */
import { expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, waitFor } from '@testing-library/react';
import { NUMERIC_SYNTAX_GUIDANCE } from '@roadmap/health-core/cell-input';
import { addLabValue, getShownErase, saveScreening } from '../lib/roadmap-data';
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
const BOXES: Record<string, { open: (view: View) => void; box: string; says?: string }> = {
  'table, new cell': { open: table(() => {}), box: '[data-metric=ldl] .bt-cell-draft input' },
  'table, empty cell': { open: table(() => {}), box: '[data-metric=apob] .bt-cell-backfill input' },
  'table, saved cell': { open: table(() => press('[data-metric=ldl] .bt-cell-clickable')), box: '.bt-cell-correcting input' },
  'table, saved cell of another test': { open: table(() => { if (at('.alr-group-header[aria-expanded=false]')) press('.alr-group-header'); press('.alr-group .bt-cell-clickable'); }), box: '.bt-cell-correcting input' },
  'value page, Add': { open: () => page(/^LDL/), box: 'form.md-add input[type=text]' },
  'value page, Correct': { open: () => { page(/^LDL/); press('.md-history-row button'); }, box: '.bt-cell-correcting input' },
  'Add a blood test': { open: () => { if (at('.alr-add-form')) return; press('.alr-add-btn', /Add a blood test/); fireEvent.change(at('.alr-add-select'), { target: { value: 'ferritin' } }); }, box: '.alr-add-value' },
  PSA: { open: view => { if (!at('#psa-input')) openRecordSheet(view, /prostate/i); }, box: '#psa-input', says: 'Enter a number' },
};

async function shown() {
  await seedGuest({ sex: 'male', birthYear: 1960, birthMonth: 1, heightCm: 178, unitSystem: 'si' }, [['ldl', 2.5], ['weight', 80]]);
  await addLabValue({ metricName: 'ferritin', unit: 'µg/L', value: 80, day: '2026-09-01' }, getShownErase());
  await saveScreening('prostate_discussion', 'will_screen', getShownErase());
  const view = render(<HealthTool />);
  await waitFor(() => expect(at('[data-topic="screening"] .mh-record-row')).toBeTruthy());
  return view;
}
const saved = async () => { const f = await recordOnDisk(); return [...f.measurements, ...(f.labValues ?? [])].map(r => `${r.value} ${r.status}`).sort(); };

// One key as a browser sends it: keydown, keypress (React's beforeinput here, read from `which`), then the insert.
function key(input: HTMLInputElement, k: string) {
  if (!fireEvent.keyDown(input, { key: k })) return;
  if (!fireEvent.keyPress(input, { key: k, charCode: k.charCodeAt(0), which: k.charCodeAt(0) })) return;
  if (k !== 'Enter') fireEvent.input(input, { inputType: 'insertText', data: k, target: { value: input.value + k } });
}
// A drop reaches a plain text box as an insert only.
const drop = (input: HTMLInputElement, text: string) => fireEvent.input(input, { inputType: 'insertFromDrop', data: null, target: { value: text } });
function paste(input: HTMLInputElement, text: string) {
  const event = createEvent.paste(input, { clipboardData: { getData: () => text } });
  if (fireEvent(input, event)) fireEvent.input(input, { inputType: 'insertFromPaste', data: text, target: { value: text } });
}
const focus = (input: HTMLInputElement) => { act(() => input.focus()); fireEvent.change(input, { target: { value: '' } }); };
const message = (input: HTMLInputElement) => input.className === 'alr-add-input alr-add-value' ? at('.alr-add-notice')?.textContent
  : input.getAttribute('aria-invalid') === 'true' && document.getElementById(input.getAttribute('aria-describedby')!)?.textContent;

const SIGNED = ['<5', '< 5', '≤5', '<=5', '>90', '> 90', '5<', '<', '-5', '5-10', '<5,2', '<0.1', '+5'];
// The PSA box reads its text only when all of it is a number.
const PSA_WORDS = ['less than 0.1', '0.1 or less', 'PSA less than 0.1 ng/mL', 'PSA 5.4', '5.4 ng/mL', '5 H', '-1,234', '1,234'];
it.each(Object.entries(BOXES))('US-02 AC4b: %s keeps every sign typed or pasted and saves nothing', async (name, { open, box, says: refusal = NUMERIC_SYNTAX_GUIDANCE }) => {
  const view = await shown();
  const before = await saved();
  const psa = name === 'PSA';
  for (const text of psa ? [...SIGNED, ...PSA_WORDS] : SIGNED) for (const route of psa ? ['type', 'paste', 'drop'] : ['type', 'paste']) {
    const says = text === '1,234' ? 'Did you mean 1234 or 1.234?' : refusal;
    open(view);
    const input = at(box);
    focus(input);
    expect(message(input) || null, 'an empty box says nothing').toBeNull();
    if (route === 'paste') paste(input, text); else if (route === 'drop') drop(input, text); else for (const k of text) key(input, k);
    expect([input.value.replace(' ', ''), message(input)], `${route} ${text}`).toEqual([text.replace(' ', ''), says]);
    key(input, 'Enter');
    if (at('form.md-add')) fireEvent.submit(at('form.md-add'));
    if (at('.md-correction')) press('.md-correction-actions button', /^Save$/);
    if (at('.alr-add-save')) expect((at('.alr-add-save') as unknown as HTMLButtonElement).disabled).toBe(true);
    expect(at('[aria-label="Save PSA"]')).toBeNull();
    expect([input.isConnected, message(input)], `Enter ${text}`).toEqual([true, says]);
    if (text === '<0.1' || text === 'less than 0.1') act(() => { window.dispatchEvent(new Event('pagehide')); });
    act(() => input.blur());
    fireEvent.focusIn(document.body);
    await wait(700);
    if (!/saved|Correct/.test(name)) expect(at(box).value, `left ${text}`).toBe(input.value);
  }
  expect(await saved()).toEqual(before);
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
  paste(input, ' ');
  expect([input.value, message(input)]).toEqual([' ', false]);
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

const vitals = (cell: string) => () => { showTables(); if (cell.includes('clickable')) press(cell); };
it.each<[string, () => void, string]>([
  ['value page, Add', () => page(/^Weight/), 'form.md-add input[type=text]'],
  ['vitals table, empty cell', vitals(''), '[data-metric=waist] .bt-cell-backfill input'],
  ['vitals table, saved cell', vitals('[data-metric=weight] .bt-cell-clickable'), '.bt-cell-correcting input'],
])('US-02 AC4b: a weight or waist box still drops the sign as it is typed (%s)', async (_name, open, box) => {
  await shown();
  open();
  focus(at(box));
  for (const k of '<5-') key(at(box), k);
  expect(at(box).value).toBe('5');
});
