import type { FormField, FormGroup } from './input-form';
import { monthOf, type ScreeningHistoryEntry } from './screening-history';
import { SCREENING_RULES } from './screening-rules';
import { longDate } from './upload-text';
import { testChoices, testLineParts } from './screening-test-sheet';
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
    && ((answer(rule.result?.key) ?? current.result) || null) === current.result;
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

export function phoneScreeningSummary(group: FormGroup, history: readonly ScreeningHistoryEntry[]): string | null {
  const current = history.find(e => e.current);
  if (!current) {
    const answer = screeningRowSummary(group, history);
    if (answer?.kind !== 'answer') return null;
    return answer.valueKind === 'month' ? longDate(answer.value) ?? answer.value : answer.value;
  }
  const parts = testLineParts(current, testChoices(group)?.methods.length ?? 0, false)
    .map(part => part === current.date ? current.dateLabel : part);
  const field = (suffix: string) => group.fields.find(f => 'key' in f && f.key === `${group.id}_followup_${suffix}`);
  const status = field('status'), date = field('date');
  if (status?.kind === 'choice' && status.value && date?.kind === 'month' && date.value >= current.date.slice(0, 7)) {
    const lower = (s: string) => s.slice(0, 1).toLowerCase() + s.slice(1);
    const answer = status.options.find(o => o.value === status.value)?.label ?? status.value;
    parts.push(lower(status.label.replace(/ status$/, '')) + ' ' + lower(answer));
  }
  return parts.join(' · ');
}
