// The record plan's screening (US-77): one row per screening the app has, each following a named authority's rule
// by age and sex, as the repo records it (evidence-screening.ts, the rule book's section 8, the library pages). The
// cards reuse today's words (screening-rules.ts) wherever they are true under that rule, and carry the authority as
// their reason, tag and sources. Dr Brad's own view, where his rule differs, is a fixed note every user gets
// (RECORD_SCREENING_VIEWS), never a card picked by age or sex. The one result-driven part is a kept exception (Brad
// 2026-12-10, "restore all"): a result that opens a follow-up shows the full plan's follow-up card in place of the
// routine card, and a raised PSA its repeat and elevated cards, under the full plan's own gates and with its own
// evidence (screening-followups.ts). Imports: the screening table, the month label, the library's static pages and
// that shared file; never suggestions-screening.ts (record-plan-bundle.test.ts holds that).
import { monthLabel } from './colonoscopy-schedule';
import { COLORECTAL_PAGE } from './library/screening-cancer';
import { BONE_DENSITY_PAGE, LUNG_PAGE, PROSTATE_PAGE } from './library/screening-more';
import { VIEW_LABEL, type LibraryPage } from './library/types';
import {
  COLORECTAL_GUIDELINE_FROM, SCREENING_REFS, inAges, ruleOf, ruleTakes, screeningAge,
  type Ages, type CardText, type ScreeningId,
} from './screening-rules';
import { endometrialBleedingCard } from './screening-bleeding';
import { psaWithholdsStart, resultCards } from './screening-followups';
import { SCREENING_EVIDENCE } from './evidence-screening';
import { attachEvidence } from './suggestions-context';
import type { ScreeningInputs, Suggestion, SuggestionReference } from './types';

/** A named authority: its name, its guideline tag, its rule in its own words, and where it says so. */
export interface Authority {
  readonly name: string;
  readonly tag: string;
  readonly statement: string;
  readonly references: readonly SuggestionReference[];
}

/** A source of a library page, by the start of its label (the URL lives once, on the page). */
function sourceOf(page: LibraryPage, label: string): SuggestionReference {
  const found = page.sources.find((s) => s.label.startsWith(label));
  if (!found) throw new Error(`record-screening: no source "${label}" on ${page.id}`);
  return { label: found.label, url: found.url };
}

const ACS = sourceOf(COLORECTAL_PAGE, 'American Cancer Society – Screening Guidelines');

/**
 * One screening as the record plan reads it. `ages` and `sex` are the authority's; `methods` are the recorded
 * methods whose repeat interval is the authority's own, the only ones a due date is worked out for (their months
 * are the screening table's). A sexed `authority` gives one per sex (bone density). `smokers`: the authority's rule
 * also needs the recorded smoking history (lung).
 */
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
    authority: { name: 'American Cancer Society', tag: 'ACS 2018', references: [ACS, sourceOf(COLORECTAL_PAGE, 'Wolf 2018')],
      statement: 'The American Cancer Society recommends starting at 45 for people at average risk and continuing through 75. It lists a stool test (FIT) every year and a colonoscopy every 10 years, among other tests, as equal options.' },
  },
  {
    id: 'breast', sex: 'female', ages: [40], methods: ['annual', 'biennial'],
    authority: { name: 'American Cancer Society', tag: 'ACS', references: [ACS],
      statement: 'The American Cancer Society recommends annual mammograms starting at age 45 (optional from 40). From 55, it recommends a mammogram every year or every 2 years, for as long as a woman is in good health and expected to live 10 more years or longer.' },
  },
  {
    id: 'cervical', sex: 'female', ages: [25, 65], methods: ['hpv_every_5yr', 'pap_every_3yr'],
    authority: { name: 'American Cancer Society', tag: 'ACS', references: [ACS],
      statement: 'The American Cancer Society recommends an HPV test every 5 years (preferred), or a Pap smear every 3 years, or an HPV and Pap co-test every 5 years, from 25 to 65.' },
  },
  {
    id: 'lung', ages: [50, 80], methods: ['annual_ldct'], smokers: true,
    authority: { name: 'American Cancer Society', tag: 'ACS 2023', references: [ACS, sourceOf(LUNG_PAGE, 'Wolf 2023')],
      statement: 'The American Cancer Society (2023) recommends annual low-dose CT screening for adults aged 50–80 who smoke or used to smoke and have a smoking history of 20 pack-years or more, however long ago they quit.' },
  },
  {
    id: 'prostate', sex: 'male', ages: [45, 69], methods: [],
    authority: { name: 'American Cancer Society', tag: 'ACS 2026', references: [ACS, sourceOf(PROSTATE_PAGE, 'American Cancer Society – Recommendations for Prostate')],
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
      female: { name: 'US Preventive Services Task Force', tag: 'USPSTF 2025', references: [sourceOf(BONE_DENSITY_PAGE, 'USPSTF 2025'), sourceOf(BONE_DENSITY_PAGE, 'USPSTF – Osteoporosis')],
        statement: 'The USPSTF (2025) recommends screening women 65 and older, and postmenopausal women under 65 at increased risk.' },
      male: { name: 'Bone Health and Osteoporosis Foundation', tag: 'BHOF 2022', references: [sourceOf(BONE_DENSITY_PAGE, 'LeBoff 2022')],
        statement: 'The Bone Health and Osteoporosis Foundation (2022) recommends testing men 70 and older, and men aged 50 to 69 with risk factors.' },
    },
  },
];

/** The colorectal start card's words under the authority's rule (today's three name Dr Brad's sequence). */
export const COLORECTAL_AUTHORITY_START: CardText = {
  title: 'Start colorectal cancer screening',
  description: 'The American Cancer Society recommends colorectal screening from 45 to 75 for people at average risk. It lists a stool test (FIT) every year and a colonoscopy every 10 years, among other tests, as equal options. Discuss with your doctor.',
};

/** Dr Brad's view where his rule differs: the library page's own view, without its result-driven intervals. */
export interface ScreeningView { readonly screening: 'colorectal' | 'dexa'; readonly label: typeof VIEW_LABEL; readonly paragraphs: readonly string[] }

function viewOf(page: LibraryPage, count: number): readonly string[] {
  const block = page.sections.flatMap((s) => s.blocks).find((b) => b.kind === 'view');
  if (block?.kind !== 'view') throw new Error(`record-screening: no view on ${page.id}`);
  return block.paragraphs.slice(0, count);
}

/** The same for every user, on every record plan: never chosen by age, sex or any value. */
export const RECORD_SCREENING_VIEWS: readonly ScreeningView[] = [
  { screening: 'colorectal', label: VIEW_LABEL, paragraphs: viewOf(COLORECTAL_PAGE, 2) },
  { screening: 'dexa', label: VIEW_LABEL, paragraphs: viewOf(BONE_DENSITY_PAGE, 1) },
];

/** A record screening card: a plan card that names its authority. */
export type RecordScreeningCard = Suggestion & { authority: string };

/** The record's screening answers by their table key (`colorectal_method`), as text ('' when unanswered). */
const answer = (s: ScreeningInputs, key: string): string => {
  const v = s[key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()) as keyof ScreeningInputs];
  return v === undefined || v === null ? '' : String(v);
};

/** The authority for this person's sex, or none (a sexed authority needs a sex). */
function authorityFor(row: RecordScreeningRow, sex: string | undefined): Authority | undefined {
  if ('name' in row.authority) return row.authority;
  return sex === 'female' || sex === 'male' ? row.authority[sex] : undefined;
}

/** Whether the authority's rule takes this person: its sex, its ages and, for lung, the smoking history. */
export function recordScreeningApplies(row: RecordScreeningRow, age: number, sex: string | undefined, s: ScreeningInputs): boolean {
  if (row.sex && row.sex !== sex) return false;
  if (!inAges(row.ages, age, sex)) return false;
  return !row.smokers || (SCREENING_REFS.lungSmoker(s) && SCREENING_REFS.lungPackYears(s));
}

/** A row's start card text and priority, in today's words where they hold under the authority. */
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

/** The next due date: the recorded month plus the method's months, as the full plan counts it; null without both. */
export function recordNextDue(lastDate: string, months: number): Date | null {
  const [year, month] = lastDate.split('-').map(Number);
  return year && month ? new Date(year, month - 1 + months) : null;
}

/** A row's methods with their months, from the screening table. */
export function methodMonths(row: RecordScreeningRow): Record<string, number> {
  const options = ruleOf(row.id).choice.options as ReadonlyArray<{ value: string; months?: number }>;
  return Object.fromEntries(row.methods.map((m) => [m, options.find((o) => o.value === m)!.months!]));
}

/** The screening cards for one person at `now`: none for an unknown age. In the table's order. A row's result cards
 *  (screening-followups.ts, the full plan's gates and evidence) stand in its place: a follow-up card in place of the
 *  routine card; a raised PSA's cards after the row, its start card withheld while the PSA is raised. */
export function recordScreeningCards(born: { birthYear?: number; birthMonth?: number }, sex: string | undefined, s: ScreeningInputs, now: Date): Array<Suggestion & { authority?: string }> {
  const age = screeningAge(born, now);
  if (age === undefined) return [];
  const cards: Array<Suggestion & { authority?: string }> = [];
  for (const row of RECORD_SCREENING_ROWS) {
    const raised = attachEvidence(resultCards(row.id, age, sex, s, now), SCREENING_EVIDENCE);
    const followup = raised.some((c) => c.id.endsWith('-followup'));
    const authority = authorityFor(row, sex);
    if (authority && !followup && recordScreeningApplies(row, age, sex, s)) cards.push(...routineCards(row, authority, age, sex, s, now));
    cards.push(...raised);
  }
  return cards;
}

/** A row's own card under its authority: the start card, else overdue or up to date by the authority's interval. */
function routineCards(row: RecordScreeningRow, authority: Authority, age: number, sex: string | undefined, s: ScreeningInputs, now: Date): RecordScreeningCard[] {
  const rule = ruleOf(row.id);
  const named = { reason: authority.statement, guidelines: [authority.tag], references: [...authority.references], authority: authority.name };
  const method = answer(s, rule.choice.key);
  if (!method || method === rule.notStarted) {
    if (row.id === 'prostate' && psaWithholdsStart(s)) return [];
    const { priority, ...text } = startCard(row, age, sex, s);
    return [{ id: `screening-${row.id}`, category: 'screening', priority, ...text, ...named }];
  }
  const months = methodMonths(row)[method];
  const last = rule.dateKey ? answer(s, rule.dateKey) : '';
  const due = months === undefined || !last ? null : recordNextDue(last, months);
  if (!due) return [];
  const overdue = now > due;
  const text = overdue ? rule.cards.overdue! : rule.cards.upToDate!;
  return [{
    id: `screening-${row.id}-${overdue ? 'overdue' : 'upcoming'}`, category: 'screening', priority: overdue ? 'attention' : 'info',
    title: text.title, description: text.description.replace('{due}', () => monthLabel(due)), ...named,
  }];
}

/** The full plan's abnormal-uterine-bleeding card, under its own trigger (suggestions-screening.ts): a woman the
 *  endometrial row takes who says there is bleeding to report. A kept exception: the person's answer raises it,
 *  never a result (Brad's standing ruling, US-77 AC9). Its evidence attaches in record-plan.ts. */
export function recordBleedingCards(born: { birthYear?: number; birthMonth?: number }, sex: string | undefined, s: ScreeningInputs, now: Date): Suggestion[] {
  const age = screeningAge(born, now);
  const rule = ruleOf('endometrial');
  return age !== undefined && ruleTakes(rule, rule.cardAges, age, sex) && s.endometrialAbnormalBleeding === 'yes_need_to_report' ? [endometrialBleedingCard()] : [];
}

