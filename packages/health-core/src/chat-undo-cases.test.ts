/**
 * US-67 AC8: when the chat's medication Undo may put its rows back, as one table both clients
 * replay. The web runs `chatUndoDecision` itself (ChatEdits.tsx); the iPhone runs it through the
 * engine's chatUndo edit, and ios/HealthRoadmapTests/ChatUndoTableTests.swift replays this table
 * there. Each case: the rows the record held, the reply's medication edits, and the rows the
 * record holds when Undo is pressed. `before` and `written` are what the reply's Undo carries,
 * made by the shared rules (`chatMedicationChange`, `chatUndoWritten`), never by hand.
 *
 * After a change: regenerate with `npx vitest run <this file> -u`, check each changed case,
 * set `tableSHA256` in ChatUndoTableTests.swift to `shasum -a 256` of the new table, and run
 * that Swift test class.
 */
import { readCode } from '../../../tests/source-code.mjs';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ProposedMedicationEdit } from './chat-edits';
import { chatMedicationChange, chatUndoDecision, chatUndoWritten, type ChatMedicationRow } from './medication-change';

const row = (medicationKey: string, drugName: string, doseValue: number | null = null, doseUnit: string | null = doseValue === null ? null : 'mg'): ChatMedicationRow =>
  ({ medicationKey, drugName, doseValue, doseUnit });
const edit = (medicationKey: ProposedMedicationEdit['medicationKey'], drugName: string, doseValue: number | null = null): ProposedMedicationEdit =>
  ({ kind: 'medication', medicationKey, drugName, doseValue, doseUnit: doseValue === null ? null : 'mg' });

const statin10 = row('statin', 'atorvastatin', 10);
const statin20 = row('statin', 'atorvastatin', 20);
const notTolerated = row('statin_escalation', 'not_tolerated');

interface Input {
  name: string;
  held: ChatMedicationRow[];
  edits: ProposedMedicationEdit[];
  current: ChatMedicationRow[];
  /** An Undo made by an engine before `written`. */
  noWritten?: true;
  outcome: 'restore' | 'refuse';
}

const INPUTS: Input[] = [
  { name: 'untouched since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)], current: [statin20], outcome: 'restore' },
  { name: 'dose changed by hand since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)], current: [row('statin', 'atorvastatin', 40)], outcome: 'refuse' },
  { name: 'drug changed by hand since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)], current: [row('statin', 'rosuvastatin', 20)], outcome: 'refuse' },
  { name: 'unit changed since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)], current: [row('statin', 'atorvastatin', 20, 'mcg')], outcome: 'refuse' },
  { name: 'reset escalation answer still not yet', held: [statin10, notTolerated], edits: [edit('statin', 'atorvastatin', 20)],
    current: [statin20, row('statin_escalation', 'not_yet')], outcome: 'restore' },
  { name: 'escalation answered since: restore, both rows written back', held: [statin10, notTolerated], edits: [edit('statin', 'atorvastatin', 20)],
    current: [statin20, row('statin_escalation', 'tolerated')], outcome: 'restore' },
  { name: 'an escalation answer the reply explicitly gave changed since', held: [notTolerated],
    edits: [edit('statin_escalation', 'not_yet')], current: [notTolerated], outcome: 'refuse' },
  { name: 'another medicine changed since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)],
    current: [statin20, row('ezetimibe', 'yes')], outcome: 'restore' },
  { name: 'a key with no row before, untouched', held: [], edits: [edit('ezetimibe', 'yes')], current: [row('ezetimibe', 'yes')], outcome: 'restore' },
  { name: 'row gone since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)], current: [], outcome: 'refuse' },
  { name: 'two edits to one key: the last one counts', held: [statin10], edits: [edit('statin', 'atorvastatin', 20), edit('statin', 'atorvastatin', 40)],
    current: [row('statin', 'atorvastatin', 40)], outcome: 'restore' },
  { name: 'one of two medicines changed since', held: [statin10], edits: [edit('statin', 'atorvastatin', 20), edit('ezetimibe', 'yes')],
    current: [statin20, row('ezetimibe', 'no')], outcome: 'refuse' },
  { name: 'an Undo with no written rows restores as before', held: [statin10], edits: [edit('statin', 'atorvastatin', 20)],
    current: [row('statin', 'atorvastatin', 40)], noWritten: true, outcome: 'restore' },
];

/** The Undo a reply carries, as both clients build it: every edit's rows, the last edit first. */
function undoOf(held: ChatMedicationRow[], edits: ProposedMedicationEdit[]): ChatMedicationRow[] {
  const stated = new Set(edits.map(e => e.medicationKey));
  const undo: ChatMedicationRow[] = [];
  for (const e of edits) undo.unshift(...chatMedicationChange(e, held, stated).undo);
  return undo;
}

function generate() {
  return {
    reference: 'packages/health-core/src/medication-change.ts chatUndoDecision',
    cases: INPUTS.map(({ name, held, edits, current, noWritten, outcome }) => {
      const before = undoOf(held, edits);
      const written = noWritten ? null : chatUndoWritten(edits);
      return { name, before, written, current, outcome };
    }),
  };
}

const TABLE = join(__dirname, '__fixtures__/chat-undo-cases.json');

describe('US-67 AC8: the chat medication Undo table', () => {
  it('equals the committed table', async () => {
    await expect(`${JSON.stringify(generate(), null, 2)}\n`).toMatchFileSnapshot('./__fixtures__/chat-undo-cases.json');
  });

  it.each(generate().cases)('$name: $outcome', ({ written, current, outcome }) => {
    expect(chatUndoDecision(written ?? undefined, current)).toBe(outcome);
  });

  it('a reset escalation answer is restored but does not guard Undo', () => {
    const [, , , , reset] = generate().cases;
    expect(reset.before.map(m => m.medicationKey)).toEqual(['statin_escalation', 'statin']);
    expect(reset.written).toEqual([statin20]);
  });

  it('matches the hash the Swift replay was checked against', () => {
    const hash = createHash('sha256').update(readFileSync(TABLE)).digest('hex');
    const swift = readCode(join(__dirname, '../../../ios/HealthRoadmapTests/ChatUndoTableTests.swift'));
    const pinned = /static let tableSHA256 = "([0-9a-f]{64})"/.exec(swift)?.[1];
    expect(pinned, 'the table changed: replay it in Swift, then update tableSHA256').toBe(hash);
  });
});
