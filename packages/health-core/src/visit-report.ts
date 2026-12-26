import { rawDose } from './mappings';
import type { RecordScreen } from './record-screen';
import type { MyDataRow } from './record-rows';
import type { RoadmapFile, ScreeningTestId } from './roadmap-file';
import type { Suggestion } from './types';
import { reportLabels as L } from './report-labels';
import { sexLabel, SUPPLEMENT_TEXT, SCREENING_TEXT } from './input-form';
import { latestAndPast } from './screening-test-sheet';
import { ruleOf } from './screening-rules';
import { medicationList, missing } from './health-records-medications';
import { TOPICS, topicSections } from './plan-sections';
import { topicRows } from './plan-topics';
import { BLOOD_PRESSURE } from './record-pressure-history';
import { egfrSourceLabels, LAB_EGFR } from './plan-rows';
import { groupLabValues, savedLabText } from './lab-series';
import { isCoreRow } from './core-rows';
import { pieces } from './library/pieces';
import { libraryLabels } from './library/labels';
import { libraryLinks } from './library/links';
import { localDay } from './merge';
import { longDate } from './upload-text';
import { knownMinorOf } from './calc-basic';
import { derivePlanInputs } from './plan-inputs';
import { MONTHS_FULL } from './month-label';

type Screen = RecordScreen<unknown>;
type Data = Screen['myData'];
type Extras = {
  day: string;
  knownMinor: boolean;
  provider?: ReturnType<typeof medicationList>;
  mixed?: Record<string, string>;
};

// Keep the previous reading’s own unit when a series mixes units.
// Pass the displayed profile, including a confirmed draft, so minor status matches the screen.
export function visitExtras(file: RoadmapFile | null | undefined, now: Date,
  shown?: { birthYear?: number | null; birthMonth?: number | null }): Extras {
  const day = localDay(now);
  if (!file) return { day, knownMinor: false };
  const mixed: Record<string, string> = Object.create(null);
  for (const group of groupLabValues(file.labValues.filter(row => !isCoreRow(row)))) {
    for (const series of group.series) {
      const before = series.points.at(-2);
      if (series.mixedUnits && before) {
        mixed[series.points.at(-1)!.id] = [savedLabText(before.value, before.comparator),
          before.unit].filter(Boolean).join(' ');
      }
    }
  }
  const knownMinor = knownMinorOf(shown
    ? { birthYear: shown.birthYear ?? undefined, birthMonth: shown.birthMonth ?? undefined }
    : derivePlanInputs(file, rawDose, now).inputs, now);
  return { day, mixed, knownMinor, provider: medicationList(file, now.toISOString()) };
}

const join = (parts: unknown[]) => parts.filter(Boolean).join(' · ');
function profileLine({ profile: p, alcoholAnswers }: Data) {
  const birth = p.birthMonth && p.birthYear ? longDate(`${p.birthYear}-${String(p.birthMonth).padStart(2, '0')}`)
    : p.birthYear ?? (p.birthMonth && MONTHS_FULL[p.birthMonth - 1]?.label);
  const alcohol = alcoholAnswers.options.find(o => o.value === p.alcohol)?.label;
  return join([p.sex && L.sex + ' ' + sexLabel(p.sex), birth, p.heightText && L.height + ' ' + p.heightText,
    alcohol && L.alcohol + ' ' + alcohol]);
}

type Row = { label: string; value: string; day: string; previous: string | null; trend: number[] | null };
type Group = { heading: string; rows: Row[] };
type Table = { columns: string[]; previous: boolean; trend: boolean; groups: Group[] };
type Lines = { heading?: string; lines: (string | { label: string; parts: string[] })[]; kind?: 'entries' | 'answer' };
const withUnit = (value: string | null, unit: string) => value && [value, unit].filter(Boolean).join(' ');
const paperDate = (day: string) => longDate(day) ?? day;
type Section = { heading: string; table?: Table; blocks?: Lines[]; notes?: Lines[]; cards?: ReturnType<typeof card>[] };

function table(heading: string, groups: Group[]): Section[] {
  if (!groups.length) return [];
  groups = [...groups.filter(g => g.heading === heading).map(g => ({ ...g, heading: '' })),
    ...groups.filter(g => g.heading !== heading)];
  const previous = groups.some(g => g.rows.some(r => r.previous));
  const trend = groups.some(g => g.rows.some(r => r.trend));
  const columns = [heading, L.latest, L.date, ...(previous ? [L.previous] : []), ...(trend ? [L.trend] : [])];
  return [{ heading, table: { columns, previous, trend, groups } }];
}

function readings({ myData: data, plan }: Screen, { mixed }: Extras) {
  const topics = topicRows({ formFull: true, weightAskedWithHeight: false, deviceHealth: false,
    screeningNote: false, derived: { whtr: false, nonHdl: false, egfr: false }, labValues: [] });
  const vital = new Set(data.vitals.map(r => r.metric));
  const remaining = new Map([...data.vitals, ...data.bloodTests, data.psa].map(r => [r.metric, r]));
  const labs = data.labTests.filter(r => !data.planRows.egfrHides || r.metric !== LAB_EGFR)
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  const measurements: Group[] = [];
  const blood: Group[] = [];
  const line = (r: MyDataRow): Row[] => r.latest ? [{
    label: r.label, value: [r.latest.value, r.unit, r.target].filter(Boolean).join(' '), day: paperDate(r.latest.day),
    previous: withUnit(r.previous, r.unit) ?? (r.series === 'lab' ? mixed?.[r.latest.id] : null) ?? null,
    trend: r.trend.length >= 3 ? r.trend : null,
  }] : [];
  for (const { topic, title } of TOPICS) {
    const rows: MyDataRow[] = [];
    for (const slot of topics[topic] ?? []) {
      const metric = slot.kind === 'core' ? slot.metric : slot.kind === 'bp' ? BLOOD_PRESSURE : null;
      if (!metric) continue;
      const row = remaining.get(metric);
      if (row) rows.push(row);
      remaining.delete(metric);
    }
    // Print PSA once with blood tests even though screening collects it.
    if (topic === 'bloodTests') rows.push(...remaining.values(), ...labs);
    const vitals = rows.filter(r => !r.series && vital.has(r.metric)).flatMap(line);
    const tests = rows.filter(r => r.series || !vital.has(r.metric)).flatMap(line);
    if (vitals.length) measurements.push({ heading: title, rows: vitals });
    if (tests.length) blood.push({ heading: title, rows: tests });
  }
  const derived: Row[] = ('tiles' in plan ? plan.tiles : []).map(t => ({
    label: t.label, value: [t.value, t.unit].filter(Boolean).join(' '), day: '', previous: null, trend: null,
  }));
  const e = data.egfr;
  if (e) derived.push({ label: join([L.egfr, egfrSourceLabels[e.source]]), value: e.value + ' ' + e.unit,
    day: paperDate(e.day), previous: withUnit(e.previous, e.unit), trend: e.trend.length >= 3 ? e.trend : null });
  if (derived.length) measurements.push({ heading: '', rows: derived });
  return [...table(L.measurements, measurements), ...table(TOPICS.find(t => t.topic === 'bloodTests')!.title, blood)];
}

function medicines(data: Data, provider: Extras['provider']) {
  const sections: Section[] = [];
  const lines = data.medicines.flatMap(m => m.summary
    ? [{ label: m.label, parts: m.status === 'taking' && m.summary !== L.taking ? [L.taking, m.summary] : [m.summary] }] : []);
  if (lines.length) sections.push({ heading: L.medicines, blocks: [{ kind: 'entries', lines }] });
  const blocks: Lines[] = [];
  for (const [key, heading] of [['current', L.current], ['past', L.past]] as const) {
    const supplied = provider?.[key].flat().map(m => join([m.displayName, m.directions, m.kind,
      m.providerStatus, m.date.replace(/\bSept (?=\d{4}\b)/g, 'Sep '), m.note !== m.providerStatus && m.note].filter(part => part !== missing)));
    if (supplied?.length) blocks.push({ kind: 'entries', heading, lines: supplied });
  }
  if (blocks.length) sections.push({ heading: L.provider, blocks });
  const active = data.supplements.active.map(s => [s.name, s.dose, s.unit].filter(v => v != null).join(' '));
  if (active.length) sections.push({ heading: SUPPLEMENT_TEXT.title, blocks: [{ kind: 'entries', lines: active }] });
  return sections;
}

function screeningAnswers(data: Data) {
  const blocks: Lines[] = [];
  const groups = new Set(data.screenings.flatMap(s => s.groups.filter(g => g.fields.length).map(g => g.id)));
  for (const section of data.screenings) {
    const answers: Lines[] = [];
    for (const group of section.groups) {
      const latest = latestAndPast(data.screeningHistory[group.id as ScreeningTestId] ?? []).latest;
      const entries = group.fields.flatMap(field => {
        // The form can ask a saved result again. The page still prints what is saved.
        if (field.kind === 'choice' && !field.value && field.key === `${group.id}_result` && latest?.resultLabel) return [{ label: field.label, parts: [latest.resultLabel] }];
        if (field.kind === 'measurement' || !field.value) return [];
        const value = field.kind === 'choice' ? field.options.find(o => o.value === field.value)?.label : field.value;
        return [{ label: field.label, parts: [field.kind === 'month' ? paperDate(field.value) : value ?? field.value] }];
      });
      if (entries.length) answers.push({ kind: 'answer', heading: group.title || section.title, lines: [...entries, ...group.notes] });
    }
    if (!answers.length) continue;
    if (section.intro) blocks.push({ lines: [section.intro] });
    blocks.push(...answers);
  }
  // A group with no fields is closed. Never replace open form answers with saved history.
  for (const id of Object.keys(data.screeningHistory) as ScreeningTestId[]) {
    const { latest: test } = latestAndPast(data.screeningHistory[id]);
    if (test && !groups.has(id)) blocks.push({ kind: 'answer', heading: ruleOf(id).title || SCREENING_TEXT.boneTitle,
      lines: [join([test.methodLabel, paperDate(test.date), test.resultLabel])] });
  }
  return blocks;
}

function card(s: Suggestion) {
  return { title: s.title, description: s.description, ingredients: s.ingredients ?? [], reason: s.reason,
    guidelines: join(s.guidelines ?? []), sources: s.references ?? [] };
}

export function buildVisitReport(screen: Screen | null | undefined, extras: Extras) {
  const sections: Section[] = [];
  const general: { heading: string; cards: ReturnType<typeof card>[] }[] = [];
  let notice: ReturnType<typeof card> | undefined;
  const questions = (screen?.plan.questions?.cards ?? []).map(q => ({
    heading: q.label, lead: q.lead, intro: q.intro, sources: q.sources,
    sections: q.sections.map(s => ({ heading: s.heading, pieces: pieces(s.blocks) })),
  }));
  if (screen) {
    const { myData, plan } = screen;
    sections.push(...medicines(myData, extras.provider), ...readings(screen, extras));
    const blocks = screeningAnswers(myData);
    const cards: ReturnType<typeof card>[] = [];
    const notes: Lines[] = [];
    if ('sections' in plan) {
      // Keep suggestions in their topics without product overlays on paper.
      const topics = topicSections(plan.sections, { medications: [], screenings: [] });
      for (const topic of topics.sections) {
        const items = [];
        for (const suggestion of topic.cards.flatMap(c => c.suggestions)) {
          if (suggestion.id === 'adults-only') notice = card(suggestion);
          else items.push(card(suggestion));
        }
        if (!items.length) continue;
        if (topic.topic === 'screening') cards.push(...items);
        else general.push({ heading: topic.title, cards: items });
      }
      // The plan already accounts for routine dates and open follow-ups.
      if (!extras.knownMinor) for (const view of plan.screeningViews) notes.push({
        heading: join([view.label, ruleOf(view.screening).title || SCREENING_TEXT.boneTitle]), lines: [...view.paragraphs],
      });
    }
    if (blocks.length || cards.length || notes.length) {
      sections.push({ heading: libraryLinks['screening-colorectal'].group, blocks, cards, notes });
    }
  }
  return {
    title: 'Your plan to discuss with your doctor', date: L.date + ' ' + paperDate(extras.day),
    profile: screen ? profileLine(screen.myData) : '', notice, sections,
    reading: questions.length || general.length ? {
      heading: libraryLabels.guides, questions, general,
    } : null,
  };
}

export type VisitReport = ReturnType<typeof buildVisitReport>;
