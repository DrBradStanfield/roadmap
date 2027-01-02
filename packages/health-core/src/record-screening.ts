// No record card is raised by a result or a symptom answer.
import { monthLabel, nextColonoscopyDue, onColonoscopySchedule } from './colonoscopy-schedule';
import { followupMonthCard, followupCardDue, getScreeningNextDueDate } from './followup-due';
import { ACS, WOLF_2018, COLORECTAL_NOTE, WOLF_2023, ACS_PROSTATE, USPSTF_2025, USPSTF_SCREENING, LEBOFF_2022, BONE_DENSITY_NOTE } from './library/screening-shared';
import { VIEW_LABEL } from './library/types';
import {
  COLORECTAL_GUIDELINE_FROM, SCREENING_REFS, addDateCards, inAges, opensFollowup, ruleOf, screeningAge,
  type Ages, type CardText, type ScreeningId,
} from './screening-rules';
import type { ScreeningInputs, Suggestion, SuggestionReference } from './types';

export interface Authority {
  readonly name: string;
  readonly tag: string;
  readonly statement: string;
  readonly references: readonly SuggestionReference[];
}

// Ages and sex follow the authority's rule. Include only methods whose
// repeat interval in the screening table is the authority's own.
export interface RecordScreeningRow {
  readonly id: ScreeningId;
  readonly authority: Authority | { readonly female: Authority; readonly male: Authority };
  readonly ages: Ages;
  readonly sex?: 'female' | 'male';
  readonly methods: readonly string[];
  readonly smokers?: true;
}

export const RECORD_SCREENING_ROWS: readonly RecordScreeningRow[] = [
  {
    id: 'colorectal', ages: [COLORECTAL_GUIDELINE_FROM, 75], methods: ['fit_annual', 'colonoscopy_10yr'],
    authority: { name: 'American Cancer Society', tag: 'ACS 2018', references: [ACS, WOLF_2018],
      statement: 'The American Cancer Society recommends starting at 45 for people at average risk and continuing through 75. It lists a stool test (FIT) every year and a colonoscopy every 10 years, among other tests, as equal options.' },
  },
  {
    id: 'breast', sex: 'female', ages: [40], methods: ['annual', 'biennial'],
    authority: { name: 'American Cancer Society', tag: 'ACS', references: [ACS],
      statement: 'The American Cancer Society recommends annual mammograms starting at age 45 (optional from 40). From 55, it recommends a mammogram every year or every 2 years, for as long as a woman is in good health and expected to live 10 more years or longer.' },
  },
  {
    id: 'cervical', sex: 'female', ages: [25, 65], methods: ['hpv_every_5yr', 'hpv_self_every_3yr', 'cotest_every_5yr', 'pap_every_3yr'],
    authority: { name: 'American Cancer Society', tag: 'ACS', references: [ACS],
      statement: 'The American Cancer Society recommends an HPV test collected by your doctor every 5 years (preferred), or a self-collected HPV test every 3 years, or an HPV and Pap co-test every 5 years, from 25 to 65. If none of these is possible, it accepts a Pap smear every 3 years.' },
  },
  {
    id: 'lung', ages: [50, 80], methods: ['annual_ldct'], smokers: true,
    authority: { name: 'American Cancer Society', tag: 'ACS 2023', references: [ACS, WOLF_2023],
      statement: 'The American Cancer Society (2023) recommends annual low-dose CT screening for adults aged 50–80 who smoke or used to smoke and have a smoking history of 20 pack-years or more, however long ago they quit.' },
  },
  {
    id: 'prostate', sex: 'male', ages: [45, 69], methods: [],
    authority: { name: 'American Cancer Society', tag: 'ACS 2026', references: [ACS, ACS_PROSTATE],
      statement: 'The American Cancer Society (November 2026) recommends screening from 50 to 69 for men at average risk, and from 45 to 69 for Black men and men with a close relative (father, brother or son) who has had prostate cancer. The tool does not ask about these risks, so its suggestions do not depend on them.' },
  },
  {
    id: 'endometrial', sex: 'female', ages: [45], methods: [],
    authority: { name: 'American Cancer Society', tag: 'ACS', references: [ACS],
      statement: 'The ACS recommends that women be informed about risks and symptoms at the onset of menopause.' },
  },
  {
    id: 'dexa', ages: { female: [65], male: [70] }, methods: [],
    authority: {
      female: { name: 'US Preventive Services Task Force', tag: 'USPSTF 2025', references: [USPSTF_2025, USPSTF_SCREENING],
        statement: 'The USPSTF (2025) recommends screening women 65 and older, and postmenopausal women under 65 at increased risk.' },
      male: { name: 'Bone Health and Osteoporosis Foundation', tag: 'BHOF 2022', references: [LEBOFF_2022],
        statement: 'The Bone Health and Osteoporosis Foundation (2022) recommends testing men 70 and older, and men aged 50 to 69 with risk factors.' },
    },
  },
];

export const COLORECTAL_AUTHORITY_START: CardText = {
  title: 'Start colorectal cancer screening',
  description: 'The American Cancer Society recommends colorectal screening from 45 to 75 for people at average risk. It lists a stool test (FIT) every year and a colonoscopy every 10 years, among other tests, as equal options. Discuss with your doctor.',
};

export interface ScreeningView { readonly screening: 'colorectal' | 'dexa'; readonly label: typeof VIEW_LABEL; readonly paragraphs: readonly string[] }

// Dr Brad's views omit result-driven intervals. Never choose them by age, sex or any value.
export const RECORD_SCREENING_VIEWS: readonly ScreeningView[] = [
  { screening: 'colorectal', label: VIEW_LABEL, paragraphs: COLORECTAL_NOTE },
  { screening: 'dexa', label: VIEW_LABEL, paragraphs: BONE_DENSITY_NOTE },
];

export type RecordScreeningCard = Suggestion & { authority: string };

const answer = (s: ScreeningInputs, key: string): string => {
  const v = s[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs];
  return v === undefined || v === null ? '' : String(v);
};

function authorityFor(row: RecordScreeningRow, sex: string | undefined): Authority | undefined {
  if ('name' in row.authority) return row.authority;
  return sex === 'female' || sex === 'male' ? row.authority[sex] : undefined;
}

export function recordScreeningApplies(row: RecordScreeningRow, age: number, sex: string | undefined, s: ScreeningInputs): boolean {
  if (row.sex && row.sex !== sex) return false;
  if (!inAges(row.ages, age, sex)) return false;
  return !row.smokers || (SCREENING_REFS.lungSmoker(s) && SCREENING_REFS.lungPackYears(s));
}

function startCard(row: RecordScreeningRow, age: number, sex: string | undefined, s: ScreeningInputs): CardText & { priority: Suggestion['priority'] } {
  const rule = ruleOf(row.id);
  switch (row.id) {
    case 'colorectal': return { ...COLORECTAL_AUTHORITY_START, priority: 'attention' };
    case 'breast': { const { priority, ...text } = SCREENING_REFS.breastStart(age); return { ...text, priority }; }
    case 'prostate': return { ...SCREENING_REFS.prostateStart(age), priority: 'info' };
    case 'dexa': return { ...SCREENING_REFS.dexaStart(age, sex), priority: 'attention' };
    case 'lung': {
      const text = rule.cards.start as CardText;
      return { title: text.title, description: text.description.replace('{packYears}', () => `${s.lungPackYears}`), priority: 'attention' };
    }
    case 'endometrial': return { ...(rule.cards.start as CardText), priority: 'info' };
    case 'cervical': return { ...(rule.cards.start as CardText), priority: 'attention' };
    default: { const exhaustive: never = row.id; return exhaustive; }
  }
}

export function methodMonths(row: RecordScreeningRow): Record<string, number> {
  const options = ruleOf(row.id).choice.options as ReadonlyArray<{ value: string; months?: number }>;
  return Object.fromEntries(row.methods.map((m) => [m, options.find((o) => o.value === m)!.months!]));
}

export function recordScreeningCards(born: { birthYear?: number; birthMonth?: number }, sex: string | undefined, s: ScreeningInputs, now: Date): RecordScreeningCard[] {
  const age = screeningAge(born, now);
  if (age === undefined) return [];
  return RECORD_SCREENING_ROWS.flatMap((row) => {
    const authority = authorityFor(row, sex);
    return authority && recordScreeningApplies(row, age, sex, s) ? routineCards(row, authority, age, sex, s, now) : [];
  });
}

function routineCards(row: RecordScreeningRow, authority: Authority, age: number, sex: string | undefined, s: ScreeningInputs, now: Date): RecordScreeningCard[] {
  const rule = ruleOf(row.id);
  const named = { reason: authority.statement, guidelines: [authority.tag], references: [...authority.references], authority: authority.name };
  const method = answer(s, rule.choice.key);
  if (!method || method === rule.notStarted) {
    const { priority, ...text } = startCard(row, age, sex, s);
    return [{ id: `screening-${row.id}`, category: 'screening', priority, ...text, ...named }];
  }
  // After completion, the due date must match the reminder schedule.
  const result = rule.result ? answer(s, rule.result.key) : undefined;
  const status = answer(s, `${row.id}_followup_status`);
  const raised = opensFollowup(rule, result);
  if (raised && status !== 'completed') return [];
  const months = methodMonths(row)[method];
  const last = rule.dateKey ? answer(s, rule.dateKey) : '';
  const routine = getScreeningNextDueDate(last, months);
  const done = answer(s, `${row.id}_followup_date`);
  const asks = routine && followupMonthCard(row.id, result, status, done, method);
  if (asks) return [{ ...asks, ...named }];
  const otherCervical = row.id === 'cervical' && method === 'other' && !!last;
  const after = raised && (routine || otherCervical) ? followupCardDue(row.id, method, result, status, done, s) : null;
  const due = raised && row.id === 'colorectal' && onColonoscopySchedule(s) ? nextColonoscopyDue(s)
    : after ?? routine;
  // Ask for a date only where one gives a due card.
  if (!due) return raised || !months ? [] : addDateCards(rule, method).map((card) => ({ ...card, ...named }));
  const overdue = now > due;
  const text = overdue ? rule.cards.overdue! : rule.cards.upToDate!;
  return [{
    id: `screening-${row.id}-${overdue ? 'overdue' : 'upcoming'}`, category: 'screening', priority: overdue ? 'attention' : 'info',
    ...(overdue && { overdueScreening: { id: row.id, date: due.getTime() } }),
    title: text.title, description: text.description.replace('{due}', () => monthLabel(due)), ...named,
  }];
}
