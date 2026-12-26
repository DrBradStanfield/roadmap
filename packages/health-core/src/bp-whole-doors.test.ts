// US-02 AC20, AC21: every door a blood pressure half enters the record by, and what it does with a fraction, written
// down once. A typed box refuses it (`readTypedValue`, the one reader behind the value page's Add and Correct, the
// vitals grid, the blood pressure widget and the upload review's typed row edit); a value stated in the chat is
// rounded to the whole mmHg, halves up (`parseProposedEdit`, where the server and the BYOK chat make an edit, and `readProposedEdits`, which both clients'
// chats read a reply through); a machine source
// stores it as given (a device's average can be 120.5).
import { describe, expect, it } from 'vitest';
import { core, EMPTY, lab, NOW } from './import-review.test-helpers';
import { readTypedValue, typedCommit } from './cell-input';
import { parseProposedEdit } from './chat-edits';
import { readProposedEdits } from './chat-edits-apply';
import { importDeviceSamples } from './device-import';
import { valueAt } from './import-review';
import { mergeFiles } from './merge';
import { appendPressurePair } from './record-edits-pressure';
import { pressureBoxText, sameAsTyped, typedText } from './typed-number';
import { formatDisplayValue } from './units-display';

const said = (field: string, displayValue: number) =>
  readProposedEdits([{ kind: 'field', field, displayValue, unitSystem: 'si', date: null }]).edits.map((e) => e.kind === 'field' && e.displayValue);
const read = { values: [core({ metric: 'systolic_bp', valueSI: 128.5, displayValue: 128.5, displayUnit: 'mmHg' })] };
const upload = valueAt(read, 'v0')!;
const stored = (file: { measurements: Array<{ value: number }> } | null) => file?.measurements.map((m) => m.value);
const pair = appendPressurePair(EMPTY, { systolic: 120.5, diastolic: 80.5, recordedAt: '2026-11-01', now: NOW });
const device = importDeviceSamples(EMPTY, [
  { externalId: 'hk-s', pairId: 'p', metricType: 'systolic_bp', value: 120.5, measuredAt: '2026-11-01T08:00:00Z' },
  { externalId: 'hk-d', pairId: 'p', metricType: 'diastolic_bp', value: 80.5, measuredAt: '2026-11-01T08:00:00Z' },
], { now: NOW, source: 'apple_health' });

describe('US-02 AC20, AC21: a blood pressure fraction, door by door', () => {
  it.each<[door: string, rule: 'refuse' | 'take' | 'round' | 'as given' | 'no change', got: () => unknown, want: unknown]>([
    // A paste or change into a pressure box (value page, vitals grid, widget, upload review row): the shared rule.
    ['a paste of "120.5" into an empty pressure box', 'refuse', () => pressureBoxText('', '120.5'), ''],
    ['a paste of "120,5"', 'refuse', () => pressureBoxText('', '120,5'), ''],
    ['a paste of "1205"', 'refuse', () => pressureBoxText('', '1205'), ''],
    ['a paste of "abc" stays, to be refused with its message (AC4c)', 'refuse', () => pressureBoxText('', 'abc'), 'abc'],
    ['a paste of a whole reading "12/8" is refused, never read as 128', 'refuse', () => pressureBoxText('', '12/8'), ''],
    ['a paste of "1-2-3" is refused, never read as 123', 'refuse', () => pressureBoxText('', '1-2-3'), ''],
    ['a paste of "12 8" over "120" keeps "120"', 'refuse', () => pressureBoxText('120', '12 8'), '120'],
    ['a paste of "BP 120 mmHg" stays (AC4c)', 'refuse', () => pressureBoxText('', 'BP 120 mmHg'), 'BP 120 mmHg'],
    ['a paste of "less than 120" stays, never read as 120 (AC4c)', 'refuse', () => pressureBoxText('', 'less than 120'), 'less than 120'],
    ['a paste of "<120" stays (AC4c)', 'refuse', () => pressureBoxText('', '<120'), '<120'],
    ['text that stayed is not a number', 'refuse', () => readTypedValue('systolic_bp', 'less than 120', 'si'), undefined],
    ['a paste of "120 mmHg" is cleaned', 'take', () => pressureBoxText('', '120 mmHg'), '120'],
    ['a change from "120" to "120.5" keeps "120"', 'refuse', () => pressureBoxText('120', '120.5'), '120'],
    ['a paste of "120.0" is 120 (a mark and zeros change no number)', 'take', () => pressureBoxText('', '120.0'), '120'],
    ['a paste of "120,00"', 'take', () => pressureBoxText('', '120,00'), '120'],
    ['a paste of "120."', 'take', () => pressureBoxText('', '120.'), '120'],
    ['a paste of "1,000" (thousands) is refused, never read as 1', 'refuse', () => pressureBoxText('', '1,000'), ''],
    ['a paste of "abc" over "120" stays too (AC4c)', 'refuse', () => pressureBoxText('120', 'abc'), 'abc'],
    ['a paste of spaces over "120" keeps "120"', 'refuse', () => pressureBoxText('120', '   '), '120'],
    ['a paste of "1.000" (thousands) is refused, never read as 1', 'refuse', () => pressureBoxText('', '1.000'), ''],
    ['a paste of "12.000"', 'refuse', () => pressureBoxText('', '12.000'), ''],
    ['a paste of "100.000"', 'refuse', () => pressureBoxText('', '100.000'), ''],
    ['a paste of "120.00" is 120', 'take', () => pressureBoxText('', '120.00'), '120'],
    ['the slash of 120/80, typed after the focus moved to the empty bottom box, changes nothing', 'take', () => pressureBoxText('', '/'), ''],
    ['the slash of "12/8", typed after 12, stays (AC4c)', 'refuse', () => pressureBoxText('12', '12/'), '12/'],
    ['the 8 of "12/8", typed next, stays and joins nothing (AC4c)', 'refuse', () => pressureBoxText('12/', '12/8'), '12/8'],
    ['a slash typed into the middle of 128 stays (AC4c)', 'refuse', () => pressureBoxText('128', '12/8'), '12/8'],
    ['a paste of "/12" after 12 is two numbers, and keeps 12 (AC20a)', 'refuse', () => pressureBoxText('12', '12/12'), '12'],
    ['the last letter of "90 mmHg" typed gives 90', 'take', () => pressureBoxText('90 mmH', '90 mmHg'), '90'],
    ['a mark typed over 120 is refused as before', 'refuse', () => pressureBoxText('120', '120.'), '120'],
    ['emptying a box by key is still a change', 'take', () => pressureBoxText('120', ''), ''],
    // A box prefilled from a stored fraction opens on the whole mmHg, never on a number it refuses.
    ['the widget\'s and the value page\'s prefill of a stored 120.5', 'round', () => typedText('systolic_bp', 120.5), '121'],
    ['a prefill of a waist keeps its decimals', 'as given', () => typedText('waist', 80.5), '80.5'],
    ['the iPhone sheet\'s prefill (the engine\'s row text) of a stored 120.5', 'round', () => formatDisplayValue('systolic_bp', 120.5, 'si'), '121'],
    // The chat restating a stored fraction (web grid prefill and iPhone banner): no change.
    ['the chat restating a stored 120.5 as 120.5', 'no change', () => sameAsTyped('systolic_bp', 120.5, 120.5), true],
    ['the chat restating a stored 120.5 as 121', 'no change', () => sameAsTyped('systolic_bp', 120.5, 121), true],
    ['the chat stating 122 over a stored 120.5', 'take', () => sameAsTyped('systolic_bp', 120.5, 122), false],
    ['the chat: a stated 39.5 rounds to 40 and is in range', 'round', () => said('diastolicBp', 39.5), [40]],
    // Text that reaches a box some other way is refused by the reader, the backstop.
    ['a typed box (value page, vitals grid, widget): "120.5"', 'refuse', () => readTypedValue('systolic_bp', '120.5', 'si'), undefined],
    ['a typed box: "120,5"', 'refuse', () => readTypedValue('systolic_bp', '120,5', 'si'), undefined],
    ['a typed box: diastolic "80.5"', 'refuse', () => readTypedValue('diastolic_bp', '80.5', 'si'), undefined],
    ['a typed box: "120"', 'take', () => readTypedValue('systolic_bp', '120', 'si'), 120],
    ['a typed box: "120.0" is 120', 'take', () => readTypedValue('systolic_bp', '120.0', 'si'), 120],
    ['a typed box for a measure with decimals: waist "80.5"', 'take', () => readTypedValue('waist', '80.5', 'si'), 80.5],
    ['a typed box for a measure with decimals: weight "72,5"', 'take', () => readTypedValue('weight', '72,5', 'si'), 72.5],
    ['the upload review\'s typed edit of a 128.5 row: "128.5"', 'refuse', () => typedCommit('128.5', upload, undefined, 'si'), { kind: 'hold' }],
    ['the upload review\'s typed edit: "130"', 'take', () => typedCommit('130', upload, undefined, 'si'), { kind: 'edit', value: 130 }],
    ['the chat (web and iPhone): systolic 120.5', 'round', () => said('systolicBp', 120.5), [121]],
    ['the chat\'s own read (server, and the BYOK chat on the self-hosted build): systolic 120.5', 'round',
      () => parseProposedEdit('propose_field_edit', { field: 'systolicBp', value: 120.5, unit: 'mmHg' }), expect.objectContaining({ displayValue: 121 })],
    ['the chat: diastolic 80.4', 'round', () => said('diastolicBp', 80.4), [80]],
    ['the chat: a weight 80.25 keeps its decimals', 'as given', () => said('weightKg', 80.25), [80.25]],
    ['a record edit (MCP, CLI): 120.5/80.5', 'as given', () => stored(pair.ok ? pair.file : null), [120.5, 80.5]],
    ['a device import (Apple Health, Fitbit): 120.5/80.5', 'as given', () => stored(device.file), [120.5, 80.5]],
    ['a cross-device merge of a record holding 120.5/80.5', 'as given', () => stored(pair.ok ? mergeFiles(pair.file, EMPTY, { deviceId: 'other', now: NOW }) : null)?.sort(), [120.5, 80.5].sort()],
    ['an upload\'s read value left as read: 128.5', 'as given', () => (lab(read).rows.v0 as { value: number }).value, 128.5],
  ])('%s: %s', (_door, _rule, got, want) => {
    expect(got()).toEqual(want);
  });
});
