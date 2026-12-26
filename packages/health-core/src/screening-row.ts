import type { FormField, FormGroup } from './input-form';
import { monthOf, type ScreeningHistoryEntry } from './screening-history';
import { SCREENING_RULES } from './screening-rules';
import { testLineParts } from './screening-test-sheet';
import type { Suggestion } from './types';

type TestSummary = { kind: 'test'; month: string; parts: string[] };
export type ScreeningRowSummary = TestSummary | { kind: 'answer'; valueKind: 'month' | 'text'; value: string } | null;

const groupRule = (group: FormGroup) => SCREENING_RULES.find(r => r.id === group.id);
export function screeningTestSummary(group: FormGroup, entry: ScreeningHistoryEntry, dateFirst = false): TestSummary {
  const count = groupRule(group)?.choice.options.filter(o => o.months !== undefined).length ?? 0;
  const parts = testLineParts(entry, count, dateFirst).filter(part => part !== entry.method && part !== entry.result);
  return { kind: 'test', month: entry.date, parts };
}

function agrees(group: FormGroup, current: ScreeningHistoryEntry, answers: readonly FormField[]) {
  const rule = groupRule(group);
  if (!rule) return false;
  const answer = (key: string | undefined) => {
    const field = answers.find(f => 'key' in f && f.key === key);
    return field && 'value' in field ? field.value : undefined;
  };
  // A question outside the form's age range has no edit. An empty answer is a clear.
  return (answer(rule.choice.key) ?? current.method) === current.method
    && monthOf(answer(rule.dateKey) ?? current.date) === current.date
    // While the form asks the result again, its blank is no edit.
    && (((answer(rule.result?.key) ?? current.result) || null) === current.result || (!answer(rule.result?.key) && group.fields.some(f => 'key' in f && f.key === rule.result?.key && !f.value)));
}

/** US-79 AC34. A stored day and an edited month name the same test within that month. */
export function screeningRowSummary(group: FormGroup, history: readonly ScreeningHistoryEntry[], answers?: readonly FormField[]): ScreeningRowSummary {
  const current = history.find(e => e.current);
  if (current && (!answers || agrees(group, current, answers))) return screeningTestSummary(group, current);
  for (const field of answers ?? group.fields) {
    if (field.kind === 'measurement' || !field.value) continue;
    if (field.kind === 'month') return { kind: 'answer', valueKind: 'month', value: monthOf(field.value) };
    const value = field.kind === 'choice' ? field.options.find(o => o.value === field.value)?.label : field.value;
    return value ? { kind: 'answer', valueKind: 'text', value } : null;
  }
  return null;
}

export function screeningRowLine(suggestion: Pick<Suggestion, 'id' | 'title' | 'description'> & { authority?: string }) {
  const due = suggestion.id.endsWith('-overdue') || suggestion.id.endsWith('-upcoming');
  return { text: due ? suggestion.description : suggestion.title, authority: suggestion.authority ?? null };
}
