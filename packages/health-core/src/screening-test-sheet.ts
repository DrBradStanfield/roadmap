// The add and edit sheet of one screening test (US-77 AC10, AC10a, AC26): its one named state, the lists it asks
// from, the Latest test and Past tests split and each test's line. Pure, no store. The iPhone keeps its own copy
// (RecordScreeningTestView.swift `TestEntry`, ScreeningRecord.swift, MyData.swift `latestAndPast`), replayed against
// the table this file generates (screening-test-sheet-cases.test.ts, ScreeningTestSheetTableTests.swift).
// Read by the table only on the web until the web sheet lands.
import { SCREENING_LABELS, type FormGroup, type FormOption } from './input-form';
import { SCREENING_TEST_IDS, type ScreeningTestId } from './roadmap-file';
import { keepsHistory, type ScreeningHistoryEntry } from './screening-history';
import { ruleOf } from './screening-rules';

/** The test's answers so far, raw values; '' for none. */
export type TestDraft = { method: string; month: string; result: string };
/** The steps the sheet draws. */
export type ShownStep = 'method' | 'month' | 'result';
/** A save or a removal in flight is a step of its own; `removing.from` is the step it began from. */
export type TestStep = { kind: ShownStep } | { kind: 'saving' } | { kind: 'removing'; from: ShownStep } | { kind: 'done' };
export interface TestEntry { step: TestStep; draft: TestDraft; message: string | null }
/** How a save or a removal landed: saved, or refused with the engine's words. */
export type Landing = { ok: true } | { ok: false; message: string };
export type TestEvent =
  | { kind: 'method'; value: string } | { kind: 'month'; value: string } | { kind: 'monthDone' }
  | { kind: 'result'; value: string } | { kind: 'save' } | { kind: 'remove' }
  | { kind: 'landed'; landing: Landing } | { kind: 'removed'; landing: Landing };

/** A one-method screening (lung's CT, DEXA's scan) starts at the month, its method taken. */
export function startTestEntry(methods: readonly string[], month: string): TestEntry {
  return methods.length === 1
    ? { step: { kind: 'month' }, draft: { method: methods[0], month, result: '' }, message: null }
    : { step: { kind: 'method' }, draft: { method: '', month, result: '' }, message: null };
}

/** An edit of a test: it opens at the result, every answer filled in. */
export function editTestEntry(test: { method: string; date: string; result: string | null }): TestEntry {
  return { step: { kind: 'result' }, draft: { method: test.method, month: test.date, result: test.result ?? '' }, message: null };
}

/** The step on screen: a save or a removal in flight keeps showing the step it began from. */
export function shownStep(s: TestEntry): ShownStep | 'done' {
  return s.step.kind === 'saving' ? 'result' : s.step.kind === 'removing' ? s.step.from : s.step.kind;
}

/** A save or a removal in flight: nothing else runs on the test until it lands. */
export const isBusy = (s: TestEntry): boolean => s.step.kind === 'saving' || s.step.kind === 'removing';

/** At the last step with a result picked: a result is required to Save. */
export const canSaveTest = (s: TestEntry): boolean => s.step.kind === 'result' && s.draft.result !== '';

export function transitionTestEntry(s: TestEntry, e: TestEvent): TestEntry {
  const step = s.step;
  if (step.kind === 'done') return s;
  if (step.kind === 'saving' || step.kind === 'removing') {
    // Only its own landing ends a save or a removal; every other event waits.
    if (e.kind !== 'landed' && e.kind !== 'removed') return s;
    if ((step.kind === 'saving') !== (e.kind === 'landed')) return s;
    if (e.landing.ok) return { ...s, step: { kind: 'done' } };
    return { ...s, step: { kind: step.kind === 'saving' ? 'result' : step.from }, message: e.landing.message };
  }
  switch (e.kind) {
    case 'remove':
      return { ...s, step: { kind: 'removing', from: step.kind }, message: null };
    case 'method':
      // A changed method asks the month and the result again.
      return { step: { kind: 'month' }, draft: { method: e.value, month: s.draft.month, result: '' }, message: null };
    case 'month':
      return { ...s, draft: { ...s.draft, month: e.value }, message: null };
    case 'monthDone':
      return step.kind === 'month' && s.draft.method !== '' && s.draft.month !== '' ? { ...s, step: { kind: 'result' } } : s;
    case 'result':
      return step.kind === 'result' ? { ...s, draft: { ...s.draft, result: e.value }, message: null } : s;
    case 'save':
      return canSaveTest(s) ? { ...s, step: { kind: 'saving' }, message: null } : s;
    default:
      return s;
  }
}

/** Each screening's result answers, as its result question offers them, so the add sheet asks for a result
 *  without writing the method and month first: a new test is written once, on Save (US-77 AC10). */
export function screeningResults(): Record<ScreeningTestId, Array<{ value: string; label: string }>> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, ((ruleOf(id).result?.options ?? []) as ReadonlyArray<{ value: string; label: string }>)
    .filter((o) => o.value !== '').map(({ value, label }) => ({ value, label }))])) as Record<ScreeningTestId, Array<{ value: string; label: string }>>;
}

/** Each result question's words, the form's own, for every screening that has one: the add sheet's result step
 *  heads its list with them before the form asks the question (US-77 AC10). */
export function screeningResultQuestions(): Partial<Record<ScreeningTestId, string>> {
  return Object.fromEntries(SCREENING_TEST_IDS.filter((id) => ruleOf(id).result).map((id) => [id, SCREENING_LABELS.result]));
}

const isTestId = (id: string): id is ScreeningTestId => (SCREENING_TEST_IDS as readonly string[]).includes(id);
const fieldOf = (group: FormGroup, key: string) => group.fields.find((f) => 'key' in f && f.key === key);

/** What the sheet asks for a screening as the form shows it now: the methods a new test can name (the method
 *  question's options less the blank, a disabled one and "Not yet started"), the results and the result step's
 *  heading (the form's result question once it asks, else the rule's). Null when the screening keeps no test
 *  history or the form does not ask its method now: no test can be added. */
export function testChoices(group: FormGroup): { methods: FormOption[]; results: FormOption[]; resultQuestion: string } | null {
  if (!isTestId(group.id) || !keepsHistory(group.id)) return null;
  const method = fieldOf(group, ruleOf(group.id).choice.key);
  if (method?.kind !== 'choice') return null;
  const result = fieldOf(group, `${group.id}_result`);
  return {
    methods: method.options.filter((o) => o.value !== '' && o.disabled !== true && o.value !== 'not_yet_started').map(({ value, label }) => ({ value, label })),
    results: screeningResults()[group.id],
    resultQuestion: result ? result.label : screeningResultQuestions()[group.id] ?? '',
  };
}

/** The sheet's Latest test (the entry health-core marks current) and its Past tests (the others, newest first). */
export function latestAndPast(entries: readonly ScreeningHistoryEntry[]): { latest: ScreeningHistoryEntry | null; past: ScreeningHistoryEntry[] } {
  const latest = entries.find((e) => e.current) ?? null;
  return { latest, past: entries.filter((e) => e !== latest) };
}

/** One test's line parts, month first or last, empty parts left out (US-77 AC23). A one-method screening leaves the
 *  method out. The month stays raw (YYYY-MM): each client writes it in its reader's language. */
export function testLineParts(e: ScreeningHistoryEntry, methodCount: number, dateFirst: boolean): string[] {
  const method = methodCount > 1 ? e.methodLabel : '';
  const parts = dateFirst ? [e.date, method, e.resultLabel ?? ''] : [method, e.date, e.resultLabel ?? ''];
  return parts.filter((p) => p !== '');
}
