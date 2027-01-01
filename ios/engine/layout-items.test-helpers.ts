import type { HealthLayout } from '../../packages/health-core/src/health-layout';
import type { RecordScreen } from '../../packages/health-core/src/record-screen';

export type Answer = RecordScreen<unknown> & { layout: HealthLayout };

/** US-73 AC33: everything My health must draw, each thing once in its topic, from the record and the plan and never from
 *  the layout. The iPhone builds the same list for itself (HealthPage.held); layout-items-cases.json holds the two together.
 *  A card's number keeps the cards in the order US-73 AC4 gives them. */
export function expectedItems({ myData: d, plan }: Answer): string[] {
  const items: string[] = [];
  const add = (topic: string, kind: string, ids: readonly string[]) => items.push(...ids.map(id => `${topic}: ${kind} ${id}`));
  const has = (metric: string) => d.bloodTests.some(r => r.metric === metric);
  const pressure = (metric: string) => metric === 'blood_pressure';
  const egfr = d.egfr && d.planRows.egfrOpens && has('creatinine') ? ['egfr'] : [];
  const vitals = d.vitals.map(r => r.metric);
  add('weight', 'value', [...vitals.filter(m => !pressure(m)).map(m => (m === 'waist' && d.whtr ? 'whtr' : m)), ...has('hba1c') ? ['hba1c'] : []]);
  add('bloodPressure', 'value', [...vitals.filter(pressure), ...has('creatinine') ? ['creatinine'] : [], ...egfr]);
  add('cholesterol', 'value', d.planRows.cholesterol);
  add('bloodTests', 'value', [...d.bloodTests.map(r => r.metric), ...d.planRows.listsPsa ? ['psa'] : [], ...egfr,
    ...d.labTests.map(r => 'lab:' + r.metric).filter(id => !(egfr.length && id === d.planRows.egfrHides)), 'add']);
  items.push('sleep: live', 'fitness: live', 'cholesterol: providerMedicines');
  for (const m of d.medicines) add(m.topic, 'medicine', [m.key]);

  const list = 'list' in d.supplements ? d.supplements.list : undefined;
  const offered = [...list?.rows ?? [], ...list?.group?.rows ?? []];
  const ticked = offered.flatMap(r => (r.savedKey ? [r.savedKey] : []));
  add('supplements', 'offered', offered.map(r => r.key));
  add('supplements', 'taken', d.supplements.active.map(r => r.key).filter(key => !ticked.includes(key)));
  add('supplements', 'stopped', d.supplements.stopped.map(r => r.key));
  items.push('supplements: add');

  const planned = 'sections' in plan ? plan : undefined;
  const all = planned?.sections.flatMap(s => s.cards.flatMap(c => c.suggestions)) ?? [];
  const known = new Set<string>(d.topicLabels.map(t => t.topic));
  const cards = new Map<string, string[]>();
  for (const { topic, cards: placed } of planned?.topics?.sections ?? [{ topic: 'other', cards: planned?.sections.flatMap(s => s.cards) ?? [] }]) {
    const id = known.has(topic) ? topic : 'other';
    // The suggested list draws the supplement cards.
    if (!(list && id === 'supplements')) cards.set(id, [...cards.get(id) ?? [], ...placed.flatMap(c => c.suggestions.map(s => s.id))]);
  }
  for (const [topic, ids] of cards) add(topic, 'card', ids.map((id, i) => `${i + 1} ${id}`));
  const onRows = planned?.topics?.screenings ?? [];
  if (d.screeningNote != null) items.push('screening: note');
  else for (const { id } of d.screenings.flatMap(s => s.groups)) {
    add('screening', 'group', [id]);
    // Its row says the first. Its sheet says the rest.
    add('screening', 'advice', onRows.filter(r => r.group === id).flatMap(r => r.suggestions.slice(0, 1).map(s => s.id)));
  }
  const drawn = new Set([...[...cards.values()].flat(), ...onRows.flatMap(r => r.suggestions.map(s => s.id)),
    ...offered.flatMap(r => [r.card?.id, ...r.product?.inside.map(i => i.card?.id) ?? []])]);
  // The waist row asks for the waist itself.
  add('nowhere', 'suggestion', [...new Set(all.map(s => s.id))].filter(id => id !== 'measure-waist' && !drawn.has(id)));
  for (const [topic, at] of Object.entries(plan.questions?.topics ?? {})) add(topic, 'question', [...at.underRows, ...at.amongCards, ...at.last]);

  const always = ['weight', 'sleep', 'fitness', 'bloodPressure', 'cholesterol', 'bloodTests', 'supplements'];
  const shown = d.screeningNote != null || d.screenings.length ? ['screening'] : [];
  items.push(...new Set([...always, ...shown, ...[...cards].flatMap(([topic, ids]) => (ids.length ? [topic] : []))]));
  return items.sort();
}

/** What a layout would draw, in the same words. */
export function layoutItems({ topics }: HealthLayout): string[] {
  return topics.flatMap(({ id: topic, groups }) => {
    const lines = groups.flatMap(g => g.lines);
    const cards = lines.flatMap(l => (l.kind === 'suggestion' ? [l.id] : []));
    return [topic, ...lines.flatMap(line => {
      switch (line.kind) {
        case 'row': case 'derived': return [`value ${line.id}`];
        case 'suggestion': return [`card ${cards.indexOf(line.id) + 1} ${line.id}`, ...line.question ? [`question ${line.question}`] : []];
        case 'question': case 'medicine': return [`${line.kind} ${line.id}`];
        case 'screening': return [`group ${line.id}`, ...line.suggestions.slice(0, 1).map(id => `advice ${id}`)];
        case 'supplement': return [`${line.source === 'list' ? 'offered' : 'taken'} ${line.id}`];
        case 'stopped': return [`stopped ${line.id}`];
        case 'action': return [line.id === 'addBloodTest' ? 'value add' : 'add'];
        case 'slot': return [{ liveMetrics: 'live', providerMedicines: 'providerMedicines', screeningNote: 'note' }[line.id]];
      }
    }).map(item => `${topic}: ${item}`)];
  }).sort();
}

/** The order of everything but the cards, which US-73 AC4 orders by priority. A group's cards are a set. */
export const layoutOrder = ({ topics }: HealthLayout, without: readonly string[] = []) => topics.map(({ id, groups }) => ({
  id, groups: groups.map(({ lines }) => {
    const cards = lines.filter(l => l.kind === 'suggestion').map(l => l.id).filter(card => !without.includes(card)).sort();
    return [...lines.filter(l => l.kind !== 'suggestion').map(l => `${l.kind} ${l.id}`), ...cards.length ? [cards.join(', ')] : []];
  }).filter(group => group.length),
}));
