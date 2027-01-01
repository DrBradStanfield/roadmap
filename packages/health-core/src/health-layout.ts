import { PRIORITY_WORDS, categoryWords } from './plan-card-words';
import { metricRows } from './plan-topics';
import { egfrSourceLabels } from './plan-rows';
import type { PlanCard, TopicId } from './plan-sections';
import { derivedHistory } from './record-derived-rows';
import type { MyDataRow } from './record-rows';
import type { AssembledScreen, RecordScreenOptions } from './record-screen';
import type { RoadmapFile, ScreeningTestId } from './roadmap-file';
import { phoneScreeningSummary, screeningRowLine } from './screening-row';
import { screeningPage, type ScreeningPage } from './screening-page';
import { tickSave, tickStep, type ShownSupplements, type SupplementSaved } from './supplement-list';
import { longDate } from './upload-text';

type Line =
  | { kind: 'row'; id: string; target?: string }
  | { kind: 'derived'; id: 'whtr' | 'egfr' | 'nonHdl'; opens: string; label?: string; target?: string }
  | { kind: 'suggestion'; id: string; question?: string }
  | { kind: 'screening'; id: string; title: string; summary: string | null; due?: string; line: string | null;
      suggestions: string[]; row?: string; add?: string; page: ScreeningPage }
  | { kind: 'question'; id: string }
  | { kind: 'medicine'; id: string; add?: string }
  | { kind: 'supplement'; id: string; source: 'list' | 'active'; heading?: string; day?: string; addDose?: string; tick?: SupplementSaved; asks?: boolean }
  | { kind: 'stopped'; id: string; heading?: string; day: string; action: string; addDose?: string }
  | { kind: 'action'; id: 'addBloodTest' | 'addSupplement'; label: string }
  | { kind: 'slot'; id: 'liveMetrics' | 'providerMedicines' | 'screeningNote' };

/** `category` stands beside `badge`. */
type Group = { heading?: string; badge?: string; category?: string; lines: Line[]; foot?: string };
export interface HealthLayout {
  topics: { id: TopicId; groups: Group[] }[];
  shortcuts: TopicId[];
  notice?: { title: string; text: string; action?: string };
  disclaimer: string;
  fdaLine?: string;
}

type Screen = AssembledScreen<unknown>;
type Data = Screen['myData'];
type IdOf = RecordScreenOptions<unknown>['idOf'];
const disclaimer = "**Disclaimer:** This tool is for educational purposes only and is not a substitute for professional medical advice. Always consult with your healthcare provider before making any health decisions. General information based on published guidelines and Dr Brad's views. It may not apply to your individual situation.";

function waistRatio(file: RoadmapFile, now: string, waist?: MyDataRow): MyDataRow | undefined {
  const { metric, label, unit, rows: [latest, previous], trend } = derivedHistory(file, now, true);
  if (!latest || !waist) return;
  return { metric, label, unit, latest: { id: latest.id, day: latest.day, value: latest.value },
    previous: previous?.value ?? null, trend: trend ?? [], switchable: false,
    target: waist.latest?.day === latest.day ? `${waist.latest.value} ${waist.unit}` : null };
}

const row = (id: string): Line => ({ kind: 'row', id });
const slot = (id: Extract<Line, { kind: 'slot' }>['id']): Group => ({ lines: [{ kind: 'slot', id }] });

function valueGroups(data: Data, ratio: MyDataRow | undefined, idOf: IdOf): Partial<Record<TopicId, Group[]>> {
  const { planRows: given, egfr, bloodTests, labTests } = data;
  const kidney: Line[] = egfr && given.egfrOpens && bloodTests.some(r => r.metric === 'creatinine')
    ? [{ kind: 'derived', id: 'egfr', opens: given.egfrOpens, label: 'eGFR', target: egfrSourceLabels[egfr.source] }] : [];
  const { weight, bloodPressure: [pressure, ...renal], bloodTests: tests } = metricRows<Line>(
    id => id === 'weight' ? { kind: 'row', id, target: given.weightTarget ?? undefined } : row(id),
    ratio ? { kind: 'derived', id: 'whtr', opens: 'waist' } : row('waist'),
    row(idOf({ kind: 'bp' })), kidney, bloodTests.map(r => r.metric),
  );
  if (given.listsPsa) tests.push(row(data.psa.metric));
  for (const lab of labTests) {
    const id = idOf({ kind: 'lab', seriesKey: lab.metric });
    if (!kidney.length || id !== given.egfrHides) tests.push(row(id));
  }
  return {
    weight: [{ lines: weight }],
    sleep: [slot('liveMetrics')], fitness: [slot('liveMetrics')],
    bloodPressure: [{ lines: [pressure] }, { lines: renal }],
    cholesterol: [{ lines: given.cholesterol.map(id => id === 'nonHdl' && given.nonHdlOpens
      ? { kind: 'derived', id, opens: given.nonHdlOpens } : row(id)) }],
    bloodTests: [{ lines: [...tests, { kind: 'action', id: 'addBloodTest', label: 'Add blood test' }] }],
  };
}

function screeningGroups({ myData: data, plan }: Screen): Group[] {
  if (data.screeningNote != null) return [slot('screeningNote')];
  const placed = 'sections' in plan ? plan.topics?.screenings : undefined;
  return data.screenings.map(section => ({
    foot: section.intro,
    lines: section.groups.map(group => {
      const { id, fields } = group;
      const suggestions = placed?.find(s => s.group === id)?.suggestions ?? [];
      const first = suggestions[0] && screeningRowLine(suggestions[0]);
      const history = data.screeningHistory[id as ScreeningTestId] ?? [];
      const summary = phoneScreeningSummary(group, history);
      return { kind: 'screening', id, title: group.title || section.title.slice(0, 1) + section.title.slice(1).toLowerCase(),
        summary, due: data.testDates[id], line: first ? [first.text, first.authority].filter(Boolean).join(' · ') : null,
        suggestions: suggestions.map(s => s.id), add: summary === null && fields.length ? 'Add' : undefined,
        row: fields.some(f => f.kind === 'measurement' && f.metric === data.psa.metric) ? data.psa.metric : undefined,
        page: screeningPage(group, history) };
    }),
  }));
}

function supplements({ active, stopped, choices, layout }: Data['supplements'], list?: ShownSupplements): Group[] {
  const groups: Group[] = [];
  const since = (r: typeof active[number]) => ({
    day: `Since ${longDate(r.startedDay) ?? r.startedDay}`, addDose: r.dose === null ? 'Add dose' : undefined,
  });
  if (list) {
    const rows = [...list.rows, ...(list.group?.rows ?? [])];
    if (rows.length) groups.push({ lines: rows.map(r => {
      const dose = r.ticked && r.dose && active.find(a => a.key === r.savedKey);
      return { kind: 'supplement', source: 'list', id: r.key, ...(dose && since(dose)),
        ...(!r.ticked && { tick: tickSave(r, { stopped, choices }), asks: tickStep(r, true) === 'open' || undefined }),
        heading: r === list.group?.rows[0] ? list.group.title : undefined };
    }) });
  }
  const lines: Line[] = active.filter(r => !list || list.others.includes(r.key)).map(r => ({
    kind: 'supplement', source: 'active', id: r.key, ...since(r),
  }));
  lines.push({ kind: 'action', id: 'addSupplement', label: layout.add });
  stopped.forEach((r, index) => lines.push({ kind: 'stopped', id: r.key, heading: index ? undefined : 'Stopped',
    day: r.stoppedDay ? `Stopped ${longDate(r.stoppedDay) ?? r.stoppedDay}` : 'Stopped', action: 'Taking again', addDose: r.dose === null ? 'Add dose' : undefined }));
  const notes = [...(list?.lines ?? [])];
  if (stopped.length) notes.unshift('Kept in your record with the day you stopped.');
  groups.push({ heading: list ? undefined : layout.taking, lines, foot: notes.join('\n') || undefined });
  return groups;
}

function cardGroups(cards: PlanCard[], links: Map<string, string>): Group[] {
  const groups: Group[] = [];
  let previous: PlanCard | undefined;
  let group: Group | undefined;
  for (const card of cards) {
    if (!group || previous?.category !== card.category || previous.priority !== card.priority) {
      const badge = card.suggestions.length > 1 ? PRIORITY_WORDS[card.priority] : undefined;
      group = { lines: [], badge, category: badge && categoryWords(card.category) };
      groups.push(group);
    }
    for (const { id } of card.suggestions) group.lines.push({ kind: 'suggestion', id, question: links.get(id) });
    previous = card;
  }
  return groups;
}

function topicGroups(id: TopicId, cards: PlanCard[], rows: Group[], after: Group[], { questions }: Screen['plan']) {
  const placement = questions?.topics[id as keyof typeof questions.topics];
  const links = new Map<string, string>();
  const standalone = (placement?.amongCards ?? []).filter(key => {
    const target = questions?.cards.find(c => c.id === key)?.suggestionId;
    if (target) links.set(target, key);
    return !target;
  });
  const guides = (keys: string[] = []): Group[] => keys.map(id => ({ lines: [{ kind: 'question', id }] }));
  const split = placement?.cardsAbove ?? 0;
  return [...rows, ...guides(placement?.underRows), ...cardGroups(cards.slice(0, split), links),
    ...guides(standalone), ...cardGroups(cards.slice(split), links), ...after, ...guides(placement?.last)];
}

export function healthLayout<Documents>(screen: AssembledScreen<Documents>, file: RoadmapFile, now: string, idOf: IdOf) {
  const { myData: data, plan } = screen;
  const whtr = waistRatio(file, now, data.vitals.find(r => r.metric === 'waist'));
  const rows = valueGroups(data, whtr, idOf);
  rows.screening = screeningGroups(screen);
  const list = 'list' in data.supplements ? data.supplements.list : undefined;
  const layout: HealthLayout = { topics: [], shortcuts: ['bloodTests', 'screening', 'supplements'], disclaimer };
  if (list?.fdaLine) layout.fdaLine = list.fdaLine;
  if ('error' in plan) layout.notice = plan.planError
    ? { title: 'Your record needs a few details', text: 'Add your sex and height in About you, and your cards appear here.', action: 'Add your details' }
    : { title: 'Some of My health could not be shown', text: 'Something went wrong inside the app.' };
  const placed = new Map<TopicId, PlanCard[]>();
  if ('sections' in plan) {
    if (!plan.topics) placed.set('other', plan.sections.flatMap(s => s.cards));
    for (const section of plan.topics?.sections ?? []) {
      const id = data.topicLabels.some(t => t.topic === section.topic) ? section.topic : 'other';
      placed.set(id, [...(placed.get(id) ?? []), ...section.cards]);
    }
  }
  for (const { topic: id } of data.topicLabels) {
    const cards = placed.get(id) ?? [];
    const after: Group[] = [];
    const medicines = data.medicines.filter(m => m.topic === id);
    if (medicines.length) after.push({ heading: 'Medications', lines: medicines.map(m => ({
      kind: 'medicine', id: m.key, add: m.summary === null ? 'Add' : undefined,
    })) });
    if (id === 'cholesterol') after.push(slot('providerMedicines'));
    let groups = topicGroups(id, cards, rows[id] ?? [], after, plan);
    if (id === 'supplements') {
      const taking = supplements(data.supplements, list);
      if (groups[0]) groups[0].heading = data.supplements.layout.cards;
      groups = list ? taking : data.supplements.layout.order.flatMap(part => part === 'taking' ? taking : groups);
    }
    if (groups.length) layout.topics.push({ id, groups });
  }
  return { layout, myData: { ...data, whtr } };
}
