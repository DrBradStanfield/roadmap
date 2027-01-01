import { expect, it, vi } from 'vitest';
import { healthLayout, type HealthLayout } from '../../packages/health-core/src/health-layout';
import type { RecordScreen } from '../../packages/health-core/src/record-screen';
import { phoneScreeningSummary } from '../../packages/health-core/src/screening-row';
import { contractSchema } from './contract-swift';
import { DOORS } from './contract';
import { screenJson } from './entry';
import { idOf, readRecord } from './my-data';
import { cases, splitCards } from './health-layout.test-helpers';
import { DEVICE, NOW, RECORDS } from './screen-golden.test-helpers';

type Answer = RecordScreen<unknown> & { layout: HealthLayout };
const read = (record: unknown, market = 'NZ'): Answer => {
  const value = JSON.parse(screenJson(JSON.stringify(record), NOW, DEVICE, '{}', false, market, true));
  expect(DOORS.screenJson.result.parse(value).layout).toEqual(value.layout);
  return value;
};
const linesOf = (l: HealthLayout) => l.topics.flatMap(t => t.groups.flatMap(g => g.lines));

function render({ layout, myData: data }: Answer) {
  const title = (id: string) => data.topicLabels.find(t => t.topic === id)!.title;
  const out = [data.firstDue?.text, layout.shortcuts.map(title).join(' / ')];
  if (layout.notice) out.push(...Object.values(layout.notice));
  for (const topic of layout.topics) {
    out.push('', title(topic.id));
    for (const group of topic.groups) {
      const rows = group.lines.map(l => {
        const { kind, id, page: _, ...fields } = { page: undefined, ...l };
        const detail = Object.entries(fields).map(([k, v]) => v == null || String(v) === '' ? '' : ` ${k}=${typeof v === 'object' && !Array.isArray(v) ? Object.values(v).join('/') : v}`).join('');
        return `${kind} ${id}${detail}`;
      });
      const card = [group.heading, group.category, group.badge, ...rows].filter(Boolean);
      const line = card.join(' | ');
      out.push(line.length > 120 ? '  • ' + card.join('\n    ') : '  • ' + line);
      if (group.foot) out.push('    ' + group.foot);
    }
  }
  out.push('', layout.disclaimer, layout.fdaLine);
  return out.filter(s => s !== undefined).join('\n') + '\n';
}

function coverage({ layout, myData: d, plan }: Answer) {
  const lines = linesOf(layout);
  const ids = (kind: typeof lines[number]['kind']) => lines.filter(l => l.kind === kind).map(l => l.id);
  const same = (got: string[], want: string[]) => expect([...got].sort()).toEqual([...want].sort());
  const screens = lines.filter(l => l.kind === 'screening');
  const questions = lines.flatMap(l => l.kind === 'suggestion' && l.question ? [l.question] : []);
  same([...ids('question'), ...questions], plan.questions?.cards.map(c => c.id) ?? []);
  same(ids('medicine'), d.medicines.map(m => m.key));
  same(ids('screening'), d.screenings.flatMap(s => s.groups.map(g => g.id)));
  if (d.firstDue) expect(ids('screening')).toContain(d.firstDue.id);
  const list = 'list' in d.supplements ? d.supplements.list : undefined;
  const offered = [...list?.rows ?? [], ...list?.group?.rows ?? []];
  const supplements = lines.filter(l => l.kind === 'supplement');
  same(supplements.filter(s => s.source === 'list').map(s => s.id), offered.map(r => r.key));
  for (const row of offered) {
    const line = supplements.find(s => s.source === 'list' && s.id === row.key);
    expect([line?.tick?.key, line?.asks], row.key).toEqual(row.ticked ? [undefined, undefined] : [row.stoppedKey ?? row.key, row.confirmInCard || undefined]);
  }
  same([...supplements.filter(s => s.source === 'active').map(s => s.id), ...offered.flatMap(r => r.savedKey ? [r.savedKey] : [])],
    d.supplements.active.map(r => r.key));
  same(ids('stopped'), d.supplements.stopped.map(r => r.key));
  const all = 'sections' in plan ? plan.sections.flatMap(s => s.cards.flatMap(c => c.suggestions)) : [];
  const suggestions = [...ids('suggestion'), ...screens.flatMap(r => r.suggestions)];
  const omitted = {
    // topicSections substitutes the waist row. The suggested list owns the supplement cards.
    waistPrompt: all.filter(s => s.id === 'measure-waist'),
    replacedByList: all.filter(s => list && s.category === 'supplements'),
  };
  same([...suggestions, ...Object.values(omitted).flat().map(s => s.id)], [...new Set(all.map(s => s.id))]);
  const labs = d.labTests.map(r => 'lab:' + r.metric);
  const rows = [...d.vitals, ...d.bloodTests, d.psa].map(r => r.metric).concat(labs);
  const derived = lines.filter(l => l.kind === 'derived');
  for (const l of derived) {
    expect(rows).toContain(l.opens);
    if (l.id === 'nonHdl') expect('tiles' in plan && plan.tiles.some(t => t.key === l.id)).toBe(true);
    else expect(d[l.id]).toBeTruthy();
  }
  // iPhone repeats core tests in Blood tests. Each location must contain exactly one.
  const blood = layout.topics.find(t => t.id === 'bloodTests')!;
  const listed = blood.groups.flatMap(g => g.lines.filter(l => l.kind === 'row').map(l => l.id));
  const hidden = [d.planRows.egfrHides, ...d.planRows.listsPsa ? [] : ['psa']];
  same(listed, [...d.bloodTests.map(r => r.metric), 'psa', ...labs].filter(id => !hidden.includes(id)));
  const repeats = d.bloodTests.map(r => r.metric);
  const omittedRows = [
    ...d.whtr ? ['waist'] : [], // ratio opens waist
    ...!d.psa.latest && !screens.some(s => s.row) ? ['psa'] : [], // no PSA or form field
    ...labs.filter(id => id === d.planRows.egfrHides), // shown under creatinine
  ];
  same([...ids('row'), ...screens.flatMap(s => s.row ? [s.row] : []), ...omittedRows], [...rows, ...repeats]);
  same(ids('derived'), [...d.whtr ? ['whtr'] : [], ...d.egfr ? ['egfr', 'egfr'] : [], ...d.planRows.nonHdlOpens ? ['nonHdl'] : []]);
  for (const t of [...layout.shortcuts, ...layout.topics.map(t => t.id)]) expect(d.topicLabels.some(l => l.topic === t)).toBe(true);
}

for (const [name, record] of Object.entries(cases)) it('US-83 AC7 ' + name, async () => {
  const answer = read(record);
  coverage(answer);
  await expect(render(answer)).toMatchFileSnapshot('./__fixtures__/health-layout/' + name + '.txt');
});

it('US-83 AC7 keeps PSA on prostate, current follow-up and calculated eGFR on creatinine', () => {
  const answer = read(cases.full);
  expect(answer.myData.planRows.listsPsa).toBe(false);
  const lines = linesOf(answer.layout);
  expect(lines).toContainEqual(expect.objectContaining({ id: 'prostate', row: 'psa' }));
  expect(lines).toContainEqual(expect.objectContaining({ id: 'colorectal', summary: 'FIT test (annual) · May 2026 · Abnormal · colonoscopy completed' }));
  expect(lines).toContainEqual(expect.objectContaining({ id: 'egfr', target: 'Calculated', opens: 'creatinine' }));
  expect(lines).toContainEqual(expect.objectContaining({ id: 'nonHdl', opens: 'total_cholesterol' }));
  expect(linesOf(read(cases.noHeight).layout)[0]).toEqual({ kind: 'row', id: 'waist' });
});

it('uses the lab eGFR page, without a second plain lab row', () => {
  const answer = read({ ...cases.full, labValues: [...cases.full.labValues, {
    id: 'lab1', metricName: 'eGFR', value: 77, unit: 'mL/min/1.73m²', recordedAt: '2026-10-19', createdAt: NOW,
    source: 'lab_import', status: 'active', correctsId: null, referenceLow: null, referenceHigh: null,
  }] });
  coverage(answer);
  expect(linesOf(answer.layout)).toContainEqual(expect.objectContaining({ id: 'egfr', opens: 'lab:egfr', target: 'Lab result' }));
});

it('groups adjacent runs on each side of a question and only badges a multi-suggestion first card', () => {
  const groups = splitCards().layout.topics[0].groups;
  expect(groups.slice(2, 6).map(g => [g.category, g.badge, ...g.lines.map(l => l.id)])).toEqual([
    ['Nutrition', 'Next step', 'a', 'b', 'c'], [undefined, undefined, 'protein'], [undefined, undefined, 'd', 'e'], ['Nutrition', 'Urgent', 'f', 'g'],
  ]);
});

it('takes suggested rows, group and footer from the selected market', () => {
  const record = { ...cases.full, supplements: [...cases.full.supplements, { ...cases.full.supplements[0],
    id: 'caps', supplementKey: 'product_microvitamin_capsules', supplementName: 'MicroVitamin Capsules', status: 'active' }] };
  for (const market of ['NZ', 'AU', 'USA']) {
    const answer = read(record, market);
    coverage(answer);
    expect(Boolean(answer.layout.fdaLine)).toBe(market === 'USA');
    if (market === 'USA') expect(linesOf(answer.layout)).toContainEqual(expect.objectContaining({ heading: 'Not in the capsules' }));
  }
});

it('US-80 AC31: a row\'s tick brings back an entry added by typing its name', () => {
  const typed = { ...cases.full.supplements[0], id: 'typed', supplementKey: 'custom_taurine', supplementName: 'taurine', doseValue: 3, doseUnit: 'g', status: 'stopped' };
  const answer = read({ ...cases.full, supplements: [...cases.full.supplements, typed] }, 'NZ');
  coverage(answer);
  expect(linesOf(answer.layout).find(l => l.kind === 'supplement' && l.id === 'taurine'))
    .toMatchObject({ source: 'list', tick: { key: 'custom_taurine', name: 'taurine', dose: 3, unit: 'g' } });
});

it('leaves legacy screen bytes alone with a fixed clock', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(NOW));
  try {
    const args = [JSON.stringify(cases.full), NOW, DEVICE, '{}', false, 'NZ'] as const;
    const legacy = screenJson(...args);
    expect(screenJson(...args, false)).toBe(legacy);
    const requested = JSON.parse(screenJson(...args, true));
    delete requested.layout;
    delete requested.myData.whtr;
    // The alcohol question names where that app keeps the answer (US-83 AC5).
    const inSettings = 'You can change it in Settings, under About you.';
    expect(legacy).toContain(inSettings);
    expect(JSON.stringify(requested)).toBe(legacy.replaceAll(inSettings, 'You can change it in About you.'));
    // The iPhone asks for the layout and has Settings, so its words stay (US-73 AC33).
    const iPhone = JSON.parse(screenJson(...args, true, true));
    delete iPhone.layout;
    delete iPhone.myData.whtr;
    expect(JSON.stringify(iPhone)).toBe(legacy);
  } finally { clock.mockRestore(); }
});

it('measures layout construction and serialization on the ten-year record', () => {
  const text = JSON.stringify(RECORDS.tenYears);
  const file = readRecord(text, NOW, DEVICE);
  const screen: RecordScreen<unknown> = JSON.parse(screenJson(text, NOW, DEVICE));
  const start = performance.now();
  let json = '';
  for (let i = 0; i < 30; i++) {
    const { layout, myData } = healthLayout(screen, file, NOW, idOf);
    json = JSON.stringify({ layout, whtr: myData.whtr });
  }
  const ms = (performance.now() - start) / 30;
  process.stdout.write(`Ten-year layout including waist summary ${Buffer.byteLength(json)} bytes, ${ms.toFixed(3)} ms\n`);
  expect(JSON.parse(json).whtr.latest).toBeDefined();
});

it('leaves a follow-up before the current test off the summary', () => {
  const { myData: d } = read(cases.full);
  const group = d.screenings.flatMap(s => s.groups).find(g => g.id === 'colorectal')!;
  const date = group.fields.find(f => 'key' in f && f.key === 'colorectal_followup_date');
  if (date?.kind !== 'month') throw new Error('Missing follow-up');
  date.value = '2026-04';
  const history = d.screeningHistory.colorectal;
  expect(phoneScreeningSummary(group, [...history].reverse())).toBe('FIT test (annual) · May 2026 · Abnormal');
});

it('US-83 AC7 keeps unplaced cards in Other and shows the iPhone failure notice', () => {
  const screen = read(cases.full);
  if (!('sections' in screen.plan)) throw new Error('Expected a plan');
  delete screen.plan.topics;
  const fallback = healthLayout(screen, cases.full, NOW, idOf).layout;
  const other = fallback.topics.find(t => t.id === 'other')!;
  expect(other.groups.flatMap(g => g.lines.map(l => l.id))).toEqual(
    screen.plan.sections.flatMap(s => s.cards.flatMap(c => c.suggestions.map(s => s.id))));
  const failed = healthLayout({ ...screen, plan: { error: 'Example', planError: false } }, cases.full, NOW, idOf);
  expect(failed.layout.notice).toEqual({ title: 'Some of My health could not be shown', text: 'Something went wrong inside the app.' });
});

it('the generated readers can skip a later line by kind', () => {
  const line = contractSchema().types.HealthLayoutLine;
  expect(line).toMatchObject({ type: 'union', discriminator: 'kind', open: true });
});
