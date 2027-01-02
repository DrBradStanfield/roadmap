import type { FormField, FormGroup } from './input-form';
import { aboutPage } from './library/links';
import { keepsHistory, type ScreeningHistoryEntry } from './screening-history';
import { ruleOf } from './screening-rules';
import type { ScreeningTestId } from './roadmap-file';
import { latestAndPast, screeningResultQuestions, screeningResults, testChoices, testLineParts } from './screening-test-sheet';

/** The question that opens each screening's guide. */
export const SCREENING_GUIDES = {
  colorectal: 'When should I be screened for colorectal cancer?',
  breast: 'When should I be screened for breast cancer?',
  cervical: 'When should I be screened for cervical cancer?',
  lung: 'When should I be screened for lung cancer?',
  prostate: 'Should I be screened for prostate cancer?',
  dexa: 'When should I have a bone density scan?',
};

/** `id` is absent on a test that no history row holds. */
export interface SheetTest { id?: string | undefined; method: string; date: string; result?: string | undefined; line?: string }

/**
 * A screening's page: its questions by where they stand. Only a correction changes the latest test, so its own answers (`shown`)
 * are read, never asked. `line` stands for them once the form asks no month. The iPhone's ScreeningRecord.swift decides the same.
 */
export interface ScreeningPage {
  latest?: SheetTest | undefined;
  shown: string[];
  followup: string[];
  asked: string[];
  past: SheetTest[];
  methodQuestion?: string | undefined;
  /** The form asks for this test, so one can be added. */
  adds: boolean;
  /** Also there for a test the form no longer asks about, with no methods, so that test can be corrected or removed. */
  tests?: NonNullable<ReturnType<typeof testChoices>> | undefined;
  /** The test on screen, sent back with each answer. */
  seen?: { method: string; date: string; result: string } | undefined;
  guide?: NonNullable<ReturnType<typeof aboutPage>> | undefined;
}

const keyOf = (field: FormField): string => (field.kind === 'measurement' ? field.metric : field.key);

export function screeningPage(group: FormGroup, history: readonly ScreeningHistoryEntry[]): ScreeningPage {
  const { id, fields } = group;
  const offered = testChoices(group);
  const keeps = keepsHistory(id as ScreeningTestId);
  const [methodKey, dateKey, resultKey] = [keeps ? ruleOf(id as ScreeningTestId).choice.key : '', `${id}_last_date`, `${id}_result`];
  const field = (key: string) => fields.find((f) => keyOf(f) === key);
  const value = (key: string) => {
    const f = field(key);
    return f && 'value' in f ? f.value : '';
  };
  const line = (e: ScreeningHistoryEntry) => testLineParts(e, offered?.methods.length ?? 0, true).map((part) => (part === e.date ? e.dateLabel : part)).join(' · ');
  const test = (e: ScreeningHistoryEntry): SheetTest => ({ id: e.id ?? undefined, method: e.method, date: e.date, result: e.result || undefined });

  const seen = { method: value(methodKey), date: value(dateKey), result: value(resultKey) };
  const split = latestAndPast(history);
  // A month after the record's save stamp is in the form and not yet in the history.
  const formTest = !history.length && seen.method && seen.method !== 'not_yet_started' && seen.date
    ? { method: seen.method, date: seen.date, result: seen.result || undefined } : undefined;
  const latest = split.latest ? { ...test(split.latest), ...(field(dateKey) ? {} : { line: line(split.latest) }) } : formTest;

  const kept = keeps && (latest || split.past.length)
    ? { methods: [], results: screeningResults()[id as ScreeningTestId], resultQuestion: screeningResultQuestions()[id as ScreeningTestId] ?? '' } : undefined;
  const keys = fields.map(keyOf);
  const own = [methodKey, dateKey, resultKey];
  const followup = keys.filter((key) => key.startsWith(`${id}_followup_`));
  const guide = aboutPage(id);
  const question = SCREENING_GUIDES[id as keyof typeof SCREENING_GUIDES];
  return {
    latest,
    shown: latest && field(dateKey) ? own.filter((key) => field(key) && (key !== methodKey || (offered?.methods.length ?? 0) > 1)) : [],
    followup: latest ? followup : [],
    asked: latest ? keys.filter((key) => !own.includes(key) && !followup.includes(key)) : keys,
    past: split.past.map((e) => ({ ...test(e), line: line(e) })),
    methodQuestion: offered ? field(methodKey)?.label : undefined,
    adds: !!offered,
    tests: offered ?? kept,
    seen: keeps ? seen : undefined,
    guide: guide && question ? { ...guide, label: question } : undefined,
  };
}
