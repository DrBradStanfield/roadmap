// @vitest-environment jsdom
/**
 * US-25 AC39 (lead M21): a paste into a guarded number box behaves as it did before the keystroke
 * guard: the box's own change handler cleans and checks it. Only one typed character is refused.
 * Chrome and Safari tell React of inserted text through TextEvent ("textInput"), a paste's whole
 * text at once; jsdom has none, so it is defined here before React loads, and each paste runs as a
 * browser runs it: the paste event, then textInput, then the browser's own insert (line breaks
 * dropped, as a one-line box does).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => {
  class TextEvent extends Event {}
  Object.assign(globalThis, { TextEvent });
});
import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { MemoryAdapter, MemoryCloud } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from '../storage/roadmap-store';
import * as data from '../lib/roadmap-data';
import { NumericInputCell } from './NumericInputCell';
import { BpInputCell } from './BpInputCell';
import { ValuePage } from './ValuePage';
import { BloodPressureWidget } from '../widgets/BloodPressure';
import { WaistToHeightWidget } from '../widgets/WaistToHeight';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...await importOriginal<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

/** Inserts `text` at the end as a browser does after `textInput`; false when that event was refused. */
function textInput(input: HTMLInputElement, text: string): boolean {
  const event = new Event('textInput', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'data', { value: text });
  input.dispatchEvent(event);
  if (event.defaultPrevented) return false;
  fireEvent.input(input, { target: { value: input.value + text.replace(/[\r\n]/g, '') } });
  return true;
}

/** A real paste of `text` at the end: the paste event (a box may insert it itself), then the browser's insert. */
function paste(input: HTMLInputElement, text: string) {
  input.setSelectionRange(input.value.length, input.value.length);
  const event = createEvent.paste(input, { clipboardData: { getData: () => text } });
  fireEvent(input, event);
  if (!event.defaultPrevented) textInput(input, text);
  return input.value;
}

/** Types `text` one key at a time, as TextEvent browsers report keys. */
function type(input: HTMLInputElement, text: string) {
  for (const key of text) textInput(input, key);
  return input.value;
}

beforeEach(async () => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockReturnValue(() => {});
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('no HTTP')));
  localStorage.clear();
  localStorage.setItem('health_roadmap_backend', 'memory');
  localStorage.setItem('health_roadmap_unit_system', 'si');
  await data.initRoadmapStore(new MemoryAdapter(new MemoryCloud()));
});
afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await data.flushRoadmapStore();
  vi.unstubAllGlobals();
});

function Cell() {
  const [value, setValue] = useState('');
  return <NumericInputCell metric="ldl" display="si" value={value} onChange={setValue} wrapperClass="test-cell" />;
}
function Bp() {
  const [sys, setSys] = useState('');
  const [dia, setDia] = useState('');
  return <BpInputCell sys={sys} dia={dia} previewStatus={null} onSysChange={setSys} onDiaChange={setDia} onEnter={() => {}}/>;
}
const valuePage = (subject: { kind: 'core'; metric: 'waist' } | { kind: 'bp' }) => {
  const view = render(<ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={[] as ApiMeasurement[]} labValues={[]}
    ctx={{ grading: { sex: 'male' }, plan: null, unitOf: () => 'si' }} onSave={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>);
  return [...view.container.querySelectorAll('form.md-add input[type="text"]')] as HTMLInputElement[];
};

/** Each guarded box kind, freshly drawn, with the box to paste into. */
const boxes: Array<[string, () => HTMLInputElement]> = [
  ['a matrix cell', () => render(<Cell />).getByRole('textbox') as HTMLInputElement],
  ['the value page\'s value', () => valuePage({ kind: 'core', metric: 'waist' })[0]],
  ['the waist-to-height widget\'s weight', () => { render(<WaistToHeightWidget />); return screen.getByLabelText(/^Weight/, { selector: 'input' }) as HTMLInputElement; }],
];
const halves: Array<[string, () => HTMLInputElement]> = [
  ['the value page\'s systolic', () => valuePage({ kind: 'bp' })[0]],
  ['the vitals grid\'s systolic', () => render(<Bp />).getByLabelText('Systolic blood pressure') as HTMLInputElement],
  ['the widget\'s systolic', () => { render(<BloodPressureWidget />); return within(screen.getByRole('group', { name: /^Reading 1/ })).getByLabelText(/^Systolic/) as HTMLInputElement; }],
];

describe('US-25 AC39: a paste is not judged by the keystroke rule', () => {
  // A matrix cell trims what is pasted (numericCellText); the other boxes keep it as pasted.
  describe.each(boxes)('%s', (name, box) => {
    it('typing still refuses a sixth digit', () => expect(type(box(), '123456')).toBe('12345'));
    it.each([['123456', '123456'], ['1.2.3', '1.2.3'], ['5.2 ', name === 'a matrix cell' ? '5.2' : '5.2 '], ['72.5\n', '72.5']])('a paste of %j goes in as %j', (text, kept) => {
      expect(paste(box(), text)).toBe(kept);
    });
  });

  // US-02 AC20: every blood pressure half takes a paste by one shared rule (health-core's pressureBoxText): everything
  // but digits and decimal marks is removed, and text that then breaks the pressure rule is refused, the box keeping
  // what it had, with no words. Before, the grid and the widget kept digits only ("120.5" went in as "1205", "Max 250
  // mmHg"), and the value page kept a paste as pasted ("120.5" saved as 120.5).
  describe.each(halves)('%s', (_name, box) => {
    it('typing still refuses a fourth digit', () => expect(type(box(), '1234')).toBe('123'));
    it.each([['120.5', ''], ['120,5', ''], ['120 mmHg', '120'], ['120 ', '120'], ['abc', ''], ['1205', ''], ['1234', '']])('a paste of %j goes in as %j', (text, kept) => {
      expect(paste(box(), text)).toBe(kept);
    });
    it('a refused paste leaves what the box had', () => {
      const input = box();
      paste(input, '12');
      expect(paste(input, '0.5')).toBe('12');
    });
  });
});
