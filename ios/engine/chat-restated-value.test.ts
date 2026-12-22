// US-67 AC4a: the iPhone chat decides whether a stated value changes a held one by the web's
// rule (US-03 AC3): the number the record shows, restated in the unit it was stated in, or the
// stored value itself, writes nothing. The web's chat pre-fills a weight or waist in its stated
// unit and a blood test (Lp(a) aside) in the record's unit, rounded; this test drives the web's
// matrix save (`routeTasksToSaves`) in the stated unit, the rule the iPhone now shares.
import { describe, expect, it } from 'vitest';
import { applyEdit, newRecord } from './my-data';
import { chatEditsJson } from './entry';
import type { ChatEditsPreview } from './chat-edits';
import type { RoadmapFile } from '../../packages/health-core/src/roadmap-file';
import { parseProposedEdit, type ProposedFieldEdit } from '../../packages/health-core/src/chat-edits';
import { cellToSI } from '../../packages/health-core/src/cell-unit';
import { FIELD_TO_METRIC } from '../../packages/health-core/src/mappings';
import { localDay } from '../../packages/health-core/src/merge';
import type { MetricType } from '../../packages/health-core/src/units';
import { routeTasksToSaves } from '../../widget-src/src/lib/matrix-save';

const NOW = '2026-11-02T08:00:00.000Z';
const TODAY = localDay(NOW);
const DAY = '2026-10-01';

const field = (f: string, value: number, unit: string) =>
  parseProposedEdit('propose_field_edit', { field: f, value, unit, date: DAY }) as ProposedFieldEdit;

function saved(file: RoadmapFile, edits: unknown): RoadmapFile {
  const outcome = applyEdit(file, { kind: 'chatEdits', part: 'review', edits, today: TODAY }, NOW);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.file;
}

type Decision = 'nothing' | 'correct' | 'add';

/** What the iPhone chat does: its banner (preview) and its Save, which must agree. */
function phone(file: RoadmapFile, edit: ProposedFieldEdit): Decision {
  const preview = JSON.parse(chatEditsJson(JSON.stringify(file), JSON.stringify([edit]), NOW, 'phone', TODAY)) as ChatEditsPreview;
  const after = saved(file, [edit]);
  const lines = preview.review?.lines ?? [];
  expect(after === file, 'the Save writes exactly when the banner shows a line').toBe(lines.length === 0);
  return lines.length === 0 ? 'nothing' : lines[0].replaces === null ? 'add' : 'correct';
}

/** The web's matrix save with the same chat value, typed in the chat's stated unit. */
async function web(file: RoadmapFile, edit: ProposedFieldEdit): Promise<Decision> {
  const metric = FIELD_TO_METRIC[edit.field] as MetricType;
  const rows = [...file.measurements, ...file.labValues] as Array<{ id: string; metricType?: string; metricName?: string; value: number; recordedAt: string; createdAt: string; status?: string }>;
  const history = rows.map((row) => ({ ...row, metricType: row.metricType ?? row.metricName! })) as Parameters<typeof routeTasksToSaves>[1];
  const held = history.find((row) => row.metricType === metric && row.recordedAt.startsWith(DAY) && (row.status ?? 'active') === 'active');
  let decision: Decision = 'nothing';
  await routeTasksToSaves(
    [{ date: DAY, values: { [metric]: cellToSI(metric, edit.displayValue, edit.unitSystem) }, expected: { [metric]: held?.id ?? null }, unit: edit.unitSystem }],
    history,
    async () => { decision = 'add'; return 'ok'; },
    async () => { decision = 'correct'; return 'ok'; },
    async () => { decision = 'add'; return 'ok'; },
  );
  return decision;
}

const blank = () => newRecord(NOW, 'phone', 'en-NZ', 'Pacific/Auckland');

describe('US-67 AC4a: the iPhone chat decides a restated value as the web does', () => {
  it.each<[string, ProposedFieldEdit | null, ProposedFieldEdit, Decision]>([
    ['185 lb over a held 84 kg (84 kg reads as 185 lb)', field('weightKg', 84, 'kg'), field('weightKg', 185, 'lbs'), 'nothing'],
    ['LDL 120 mg/dL over a held 3.1 mmol/L (shown as 120)', field('ldlC', 3.1, 'mmol/L'), field('ldlC', 120, 'mg/dL'), 'nothing'],
    ['84 kg over a held 84 kg', field('weightKg', 84, 'kg'), field('weightKg', 84, 'kg'), 'nothing'],
    ['84.04 kg over a held 84.04 kg (shown 84.0): the stored value itself', field('weightKg', 84.04, 'kg'), field('weightKg', 84.04, 'kg'), 'nothing'],
    ['185.2 lb over a held 84 kg: the stated number is never rounded', field('weightKg', 84, 'kg'), field('weightKg', 185.2, 'lbs'), 'correct'],
    ['190 lb over a held 84 kg', field('weightKg', 84, 'kg'), field('weightKg', 190, 'lbs'), 'correct'],
    ['84.1 kg over a held 84 kg', field('weightKg', 84, 'kg'), field('weightKg', 84.1, 'kg'), 'correct'],
    ['LDL 121 mg/dL over a held 3.1 mmol/L (matrix typed in mg/dL; the web chat fills 3.1)', field('ldlC', 3.1, 'mmol/L'), field('ldlC', 121, 'mg/dL'), 'correct'],
    ['185 lb on an empty day', null, field('weightKg', 185, 'lbs'), 'add'],
  ])('%s', async (_name, first, edit, expected) => {
    const file = first ? saved(blank(), [first]) : blank();
    expect({ phone: phone(file, edit), web: await web(file, edit) }).toEqual({ phone: expected, web: expected });
  });
});
