// iOS mirrors this state machine and split (RecordScreeningTestView.swift, ScreeningRecord.swift, MyData.swift).
import { SCREENING_LABELS, type FormGroup, type FormOption } from './input-form';
import { SCREENING_TEST_IDS, type ScreeningTestId } from './roadmap-file';
import { keepsHistory, type ScreeningHistoryEntry } from './screening-history';
import { ruleOf } from './screening-rules';

// Raw answers, '' for none.
export type TestDraft = { method: string; month: string; result: string };
export type ShownStep = 'method' | 'month' | 'result';
// `removing.from` is the step where removal began.
export type TestStep = { kind: ShownStep } | { kind: 'saving' } | { kind: 'removing'; from: ShownStep } | { kind: 'done' };
export interface TestEntry { step: TestStep; draft: TestDraft; message: string | null }
export type Landing = { ok: true } | { ok: false; message: string };
export type TestEvent =
  | { kind: 'method'; value: string } | { kind: 'month'; value: string } | { kind: 'monthDone' } | { kind: 'monthAgain' }
  | { kind: 'result'; value: string } | { kind: 'save' } | { kind: 'remove' }
  | { kind: 'landed'; landing: Landing } | { kind: 'removed'; landing: Landing };

export function startTestEntry(methods: readonly string[], month: string): TestEntry {
  return methods.length === 1
    ? { step: { kind: 'month' }, draft: { method: methods[0], month, result: '' }, message: null }
    : { step: { kind: 'method' }, draft: { method: '', month, result: '' }, message: null };
}

export function editTestEntry(test: { method: string; date: string; result: string | null }): TestEntry {
  return { step: { kind: 'result' }, draft: { method: test.method, month: test.date, result: test.result ?? '' }, message: null };
}

export function shownStep(s: TestEntry): ShownStep | 'done' {
  return s.step.kind === 'saving' ? 'result' : s.step.kind === 'removing' ? s.step.from : s.step.kind;
}

// Nothing else runs on the test until the save or removal lands.
export const isBusy = (s: TestEntry): boolean => s.step.kind === 'saving' || s.step.kind === 'removing';

export const canSaveTest = (s: TestEntry): boolean => s.step.kind === 'result' && s.draft.result !== '';

export function transitionTestEntry(s: TestEntry, e: TestEvent): TestEntry {
  const step = s.step;
  if (step.kind === 'done') return s;
  if (step.kind === 'saving' || step.kind === 'removing') {
    if (e.kind !== 'landed' && e.kind !== 'removed') return s;
    if ((step.kind === 'saving') !== (e.kind === 'landed')) return s;
    if (e.landing.ok) return { ...s, step: { kind: 'done' } };
    return { ...s, step: { kind: step.kind === 'saving' ? 'result' : step.from }, message: e.landing.message };
  }
  switch (e.kind) {
    case 'remove':
      return { ...s, step: { kind: 'removing', from: step.kind }, message: null };
    case 'method':
      return { step: { kind: 'month' }, draft: { method: e.value, month: s.draft.month, result: '' }, message: null };
    case 'month':
      return { ...s, draft: { ...s.draft, month: e.value }, message: null };
    case 'monthDone':
      return step.kind === 'month' && s.draft.method !== '' && s.draft.month !== '' ? { ...s, step: { kind: 'result' } } : s;
    case 'monthAgain':
      return step.kind === 'result' ? { ...s, step: { kind: 'month' }, message: null } : s;
    case 'result':
      return step.kind === 'result' ? { ...s, draft: { ...s.draft, result: e.value }, message: null } : s;
    case 'save':
      return canSaveTest(s) ? { ...s, step: { kind: 'saving' }, message: null } : s;
    default:
      return s;
  }
}

// Write a new test once, on Save.
export function screeningResults(): Record<ScreeningTestId, Array<{ value: string; label: string }>> {
  return Object.fromEntries(SCREENING_TEST_IDS.map((id) => [id, ((ruleOf(id).result?.options ?? []) as ReadonlyArray<{ value: string; label: string }>)
    .filter((o) => o.value !== '').map(({ value, label }) => ({ value, label }))])) as Record<ScreeningTestId, Array<{ value: string; label: string }>>;
}

export function screeningResultQuestions(): Partial<Record<ScreeningTestId, string>> {
  return Object.fromEntries(SCREENING_TEST_IDS.filter((id) => ruleOf(id).result).map((id) => [id, SCREENING_LABELS.result]));
}

const isTestId = (id: string): id is ScreeningTestId => (SCREENING_TEST_IDS as readonly string[]).includes(id);
const fieldOf = (group: FormGroup, key: string) => group.fields.find((f) => 'key' in f && f.key === key);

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

// Pass entries newest first. Latest is the entry marked current.
export function latestAndPast(entries: readonly ScreeningHistoryEntry[]): { latest: ScreeningHistoryEntry | null; past: ScreeningHistoryEntry[] } {
  const latest = entries.find((e) => e.current) ?? null;
  return { latest, past: entries.filter((e) => e !== latest) };
}

// The month stays raw (YYYY-MM). Each client writes it in its reader's language.
export function testLineParts(e: ScreeningHistoryEntry, methodCount: number, dateFirst: boolean): string[] {
  const method = methodCount > 1 ? e.methodLabel : '';
  const parts = dateFirst ? [e.date, method, e.resultLabel ?? ''] : [method, e.date, e.resultLabel ?? ''];
  return parts.filter((p) => p !== '');
}
