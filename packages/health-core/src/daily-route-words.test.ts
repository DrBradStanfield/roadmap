// US-67 AC2b (2026-12-30): a unit in mg that says every day and otherwise holds only route or form words is an every-day unit.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { createCoreRow } from './blood-tests';
import { buildChatContextJson, buildRecordChatContextJson } from './chat-context';
import { NOT_DAILY_ASK, TOTAL_ASK } from './chat-edit-dose';
import { medicationDoseAsk, parseProposedEdit, PROPOSE_MEDICATION_EDIT_TOOL } from './chat-edits';
import { chatContextOf } from './chat-payload';
import { callTool } from './mcp-tools';
import { recordMedicineRows } from './record-medicine-rows';
import { createEmptyFile, type RoadmapFile } from './roadmap-file';

const NOW = '2026-12-30T08:00:00.000Z';
const rows = (doseUnit: string, medicationKey = 'statin', drugName = 'atorvastatin') => [
  { id: 'a', medicationKey, drugName, doseValue: 10, doseUnit, updatedAt: NOW, lamport: 1 },
  { id: 'b', medicationKey: 'ezetimibe', drugName: 'yes', doseValue: null, doseUnit: null, updatedAt: NOW, lamport: 1 },
] as RoadmapFile['medications'];
const file = (doseUnit: string): RoadmapFile => ({
  ...createEmptyFile({ deviceId: 'web', now: NOW }), medications: rows(doseUnit),
  profile: { sex: 'male', heightCm: 175, birthYear: 1970, birthMonth: 1, updatedAt: NOW, lamport: 1 } as RoadmapFile['profile'],
  labValues: [createCoreRow({ id: 'l', metric: 'ldl', value: 3, recordedAt: NOW, createdAt: NOW })],
});
const payload = (doseUnit: string) => chatContextOf({ heightCm: 175, sex: 'male', birthYear: 1970, birthMonth: 1, ldlC: 3 }, 'si', rows(doseUnit), [], []);
type Read = { medications: unknown; suggestions?: Array<{ id: string }>; currentSuggestions?: Array<{ id: string }> };
/** The medicines and the statin card of get_plan and the own-key chat; the site chat's medicines. */
function readers(doseUnit: string) {
  const plan = JSON.parse((callTool('get_plan', {}, { file: file(doseUnit), now: NOW }) as { text: string }).text) as Read;
  const own = JSON.parse(buildChatContextJson(payload(doseUnit), undefined, { now: new Date(NOW) })!) as Read;
  const card = (list: Array<{ id: string }> = []) => list.map((s) => s.id).filter((id) => id.startsWith('med-'));
  return { medicines: [plan, own, JSON.parse(buildRecordChatContextJson(payload(doseUnit))!) as Read].map((r) => r.medications), cards: [card(plan.suggestions), card(own.currentSuggestions)] };
}
const EDIT = PROPOSE_MEDICATION_EDIT_TOOL.name;
const said = (doseUnit: string, more = {}) => ({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit, ...more });

const WORDS = ['by mouth', 'po', 'p.o.', 'oral', 'orally', 'tablet', 'tab', 'capsule', 'cap'];
const ONCE = WORDS.flatMap((w) => [`mg ${w} daily`, `mg daily ${w}`, `mg once daily, ${w}`, `MG ${w.toUpperCase()} QD`, `mg (${w}) every day`]);

describe('US-67 AC2b: every day, with route and form words', () => {
  it.each([...ONCE, 'milligrams by mouth daily', 'mg oral tablet daily', 'mg tablet by mouth at bedtime', 'mg daily (oral tablet)'])('"%s": the dose counts, in the plan and in both chats', (unit) => {
    expect(readers(unit)).toEqual(readers('mg'));
    expect(readers(unit).cards).toEqual([['med-statin-increase'], ['med-statin-increase']]);
  });
  it.each(ONCE)('the chat saves "%s" as plain mg, and asks nothing', (unit) => {
    expect(medicationDoseAsk(EDIT, said(unit))).toBeNull();
    expect(parseProposedEdit(EDIT, said(unit))).toMatchObject({ doseValue: 10, doseUnit: unit.slice(0, 2) });
    expect(parseProposedEdit(EDIT, said(unit, { drugName: 'atorvastatin 20 mg', doseValue: undefined }))).toMatchObject({ doseValue: 20, doseUnit: 'mg' });
  });
});

describe('US-67 AC2b: what stays not every-day', () => {
  it.each([
    'mg po', 'mg by mouth', 'mg tablet', 'mg oral tablet', 'mg with food', 'mg daily with food', 'mg hs', 'mg qam', 'mg po hs', 'mg pill daily',
    'mg weekly', 'mg po weekly', 'mg weekly po', 'mg tablet weekly', 'mg every other day', 'mg by mouth every other day', 'mg every po other day', 'mg po qod',
    'mg po daily except Sunday', 'mg po daily weekly', 'mg tablet 3x/week', 'mg po 5 days a week',
    // Only once a day counts here.
    'mg by mouth twice daily', 'mg twice daily po', 'mg po bid', 'mg tablet twice daily', 'mg po tid', 'mg po q12h',
    'mg twice-a-day', 'mg 2 doses a day', 'mg two doses per day', 'mg x2 daily', 'mg am and pm', 'mg every morning and every night', 'mg in the morning and in the evening',
    'mg 12 hourly', 'mg every twelve hours', 'mg/12h', 'mg 48 hourly', 'mg x 2 days', 'mg weekly BD pen', 'mg 1/2 per day',
    // A count of tablets changes the dose.
    'mg tablets daily', 'mg daily tablets', 'mg tabs daily', 'mg capsules a day', 'mg daily (caps)', 'mg tablets twice daily',
    'mg 2 tablets daily', '2 tablets daily', 'mg half tablet daily', 'mg 1/2 tablet daily', 'mg 0.5 tablet daily', 'mg two tablets po daily', 'mg 2x tablets daily', 'mg twice tablets daily',
    'mg daily 2 tablets', 'mg daily (2 tablets)', 'mg daily 2x tablets', 'mg daily two caps', 'mg tablets 2 daily', 'mg 2 po daily', '2 po daily', 'po daily', 'mg/tablet daily',
    // The rule is for mg only.
    'mcg po daily', 'mcg daily by mouth', 'micrograms orally daily', 'g po daily',
  ])('"%s": the dose is not known, and the chat asks before saving', (unit) => {
    const { medicines, cards } = readers(unit);
    for (const m of medicines) expect(m).toMatchObject({ statin: { drug: 'atorvastatin', dose: null }, dosesAsSaved: { statin: expect.stringMatching(/^10 /) } });
    expect(cards).toEqual([['med-statin-dose'], ['med-statin-dose']]);
    expect(parseProposedEdit(EDIT, said(unit))).toBeNull();
    expect(medicationDoseAsk(EDIT, said(unit))).toBe(/twice daily|bid|tid|q12h|twice-a|doses|x2|am and|morning and|12 hourly|twelve|\/12h/.test(unit) ? TOTAL_ASK : NOT_DAILY_ASK);
  });
  it('My health prints the saved words', () => {
    expect(recordMedicineRows(rows('mg by mouth daily')).find((r) => r.key === 'statin')?.summary).toBe('Atorvastatin 10 mg by mouth daily');
  });
});
