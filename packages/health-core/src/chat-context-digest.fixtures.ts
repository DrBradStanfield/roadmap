/**
 * Test-only: one sha256 per record of what every chat but the iPhone app's reads (US-77 AC15): buildChatContextJson's
 * output for the record's payload, and run_roadmap's web result for two stated values. Run at GOLDEN_NOW in New
 * Zealand (the caller pins both), over the record plan's golden and grid records. chat-context.full-digest.json holds
 * the digests the code before US-77 AC15 gave; chat-context-digest.test.ts holds the current code to them.
 * Synthetic data only.
 */
import { createHash } from 'node:crypto';
import { currentValueRows } from './blood-tests';
import { chatContextOf } from './chat-payload';
import { fileScreeningRows } from './file-inputs';
import type { ApiMedication } from './mappings';
import { migrateFile } from './migrate';
import { derivePlanInputs } from './plan-inputs';
import { recordGoldenRecords, recordGrid } from './record-plan.fixtures';
import type { RoadmapFile } from './roadmap-file';

type Build = (payload: unknown) => string | null;
type ToolResults = (blocks: Array<{ type: string; id: string; name: string; input: unknown }>, guestInputs: unknown) => unknown;

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const STATED = [
  [{ field: 'ldlC', value: 6.5, unit: 'mmol/L' }],
  [{ field: 'creatinine', value: 150, unit: 'umol/L' }],
];

/** name → digest of the context and the two web run_roadmap results, for each record. */
export function contextDigests(build: Build, toolResults: ToolResults, now: string): Record<string, string> {
  const records: Array<[string, RoadmapFile]> = [
    ...Object.entries(recordGoldenRecords()).map(([name, raw]): [string, RoadmapFile] => [name, migrateFile(raw, { deviceId: 'digest', now })]),
    ...recordGrid(),
  ];
  return Object.fromEntries(records.map(([name, file]) => {
    const { inputs, unitSystem } = derivePlanInputs(file);
    const payload = chatContextOf(inputs, unitSystem, file.medications as unknown as ApiMedication[], fileScreeningRows(file.screenings), currentValueRows(file));
    const runs = STATED.map((values) => JSON.stringify(toolResults([{ type: 'tool_use', id: 't', name: 'run_roadmap', input: { values } }], payload)));
    return [name, sha(JSON.stringify([build(payload), ...runs]))];
  }));
}
