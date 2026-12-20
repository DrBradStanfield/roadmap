import type { FormField, FormGroup } from './input-form';
import { monthOf, type ScreeningHistoryEntry } from './screening-history';
import { SCREENING_RULES } from './screening-rules';
import { testChoices } from './screening-test-sheet';
import type { Suggestion } from './types';

type TestSummary = { kind: 'test'; methodLabel: string | null; month: string; resultLabel: string | null };
export type ScreeningRowSummary = TestSummary | { kind: 'answer'; valueKind: 'month' | 'text'; value: string } | null;

export function screeningTestSummary(group: FormGroup, entry: ScreeningHistoryEntry): TestSummary {
  const multiple = (testChoices(group)?.methods.length ?? 0) > 1;
  return { kind: 'test', methodLabel: multiple ? entry.methodLabel : null, month: entry.date, resultLabel: entry.resultLabel };
}

function agrees(group: FormGroup, current: ScreeningHistoryEntry, answers: readonly FormField[]) {
  const rule = SCREENING_RULES.find(r => r.id === group.id);
  if (!rule) return false;
  const answer = (key: string | undefined) => {
    const field = answers.find(f => 'key' in f && f.key === key);
    return field && 'value' in field ? field.value : undefined;
  };
  // A question outside the form's age range has no edit. An empty answer is a clear.
  return (answer(rule.choice.key) ?? current.method) === current.method
    && monthOf(answer(rule.dateKey) ?? current.date) === current.date
    && ((answer(rule.result?.key) ?? current.result) || null) === current.result;
}

/** US-79 AC34. A stored day and an edited month name the same test within that month. */
export function screeningRowSummary(group: FormGroup, history: readonly ScreeningHistoryEntry[], answers?: readonly FormField[]): ScreeningRowSummary {
  const current = history.find(e => e.current);
  if (current && (!answers || agrees(group, current, answers))) return screeningTestSummary(group, current);
  for (const field of answers ?? group.fields) {
    if (field.kind === 'measurement' || !field.value) continue;
    if (field.kind === 'month') return { kind: 'answer', valueKind: 'month', value: monthOf(field.value) };
    const label = field.kind === 'choice' && field.options.find(o => o.value === field.value)?.label;
    return { kind: 'answer', valueKind: 'text', value: label || field.value };
  }
  return null;
}

export function screeningRowLine(suggestion: Pick<Suggestion, 'id' | 'title' | 'description'> & { authority?: string }) {
  const due = suggestion.id.endsWith('-overdue') || suggestion.id.endsWith('-upcoming');
  return { text: due ? suggestion.description : suggestion.title, authority: suggestion.authority ?? null };
}
