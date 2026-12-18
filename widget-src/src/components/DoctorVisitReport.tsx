import type { ReactNode } from 'react';
import { localDay } from '@roadmap/health-core/merge';
import { reportLabels as L } from '@roadmap/health-core/report-labels';
import { sexLabel, SUPPLEMENT_TEXT, SCREENING_TEXT } from '@roadmap/health-core/input-form';
import { latestAndPast } from '@roadmap/health-core/screening-test-sheet';
import { ruleOf } from '@roadmap/health-core/screening-rules';
import type { ScreeningTestId } from '@roadmap/health-core/roadmap-file';
import { medicationList } from '@roadmap/health-core/health-records-medications';
import { TOPICS } from '@roadmap/health-core/plan-sections';
import { topicRows } from '@roadmap/health-core/plan-topics';
import { BLOOD_PRESSURE } from '@roadmap/health-core/record-pressure-history';
import type { MyDataRow } from '@roadmap/health-core/record-rows';
import type { Suggestion } from '@roadmap/health-core/types';
import { pieces } from '@roadmap/health-core/library/pieces';
import type { recordScreen, readableRecordSync } from '../lib/roadmap-data';
import { subjectKey } from '../lib/my-data-rows';
import { ReadingText } from './library/ReadingText';
import { LibrarySources } from './library/LibrarySources';

export type ReportReader = (now: Date) => {
  screen: ReturnType<typeof recordScreen>;
  file: ReturnType<typeof readableRecordSync>;
};
type Screen = NonNullable<ReturnType<typeof recordScreen>>;
type Data = Screen['myData'];

function Profile({ data }: { data: Data }) {
  const p = data.profile;
  const fields = [
    [L.sex, p.sex && sexLabel(p.sex)], [L.year, p.birthYear], [L.month, p.birthMonth],
    [L.height, p.heightText], [L.alcohol, data.alcoholAnswers.options.find(o => o.value === p.alcohol)?.label],
  ];
  const text = fields.filter(([, value]) => value != null).map(pair => pair.join(' ')).join(' · ');
  return text && <p>{text}</p>;
}

function Trend({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const points = values.map((v, i) => [1 + 78 * i / (values.length - 1), span ? 21 - 20 * (v - min) / span : 11].join(','));
  return <svg viewBox="0 0 80 22"><polyline points={points.join(' ')} fill="none" stroke="currentColor"/></svg>;
}

type PrintedRow = Pick<MyDataRow, 'label' | 'unit' | 'latest' | 'previous' | 'trend' | 'target'>;

function Readings({ title, rows }: { title: string; rows: PrintedRow[] }) {
  if (!rows.length) return null;
  return <table>
    <thead><tr><th>{title}</th><th>{L.latest}</th><th>{L.date}</th><th>{L.previous}</th><th>{L.trend}</th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.latest?.id}>
      <th scope="row">{row.label}</th>
      <td>{row.latest?.value} {row.unit}{row.target && <div>{row.target}</div>}</td>
      <td>{row.latest?.day}</td><td>{row.previous}</td><td><Trend values={row.trend}/></td>
    </tr>)}</tbody>
  </table>;
}

function Measurements({ data }: { data: Data }) {
  // Use the full form's underlying measurements. Derived values have their own table.
  const topics = topicRows({ formFull: true, weightAskedWithHeight: false, deviceHealth: false,
    screeningNote: false, derived: { whtr: false, nonHdl: false, egfr: false }, labValues: [] });
  const remaining = new Map([...data.vitals, ...data.bloodTests, data.psa].filter(r => r.latest).map(r => [r.metric, r]));
  const labs = data.labTests.filter(row => row.latest &&
    subjectKey({ kind: 'lab', seriesKey: row.metric }) !== data.planRows.egfrHides);
  return <>{TOPICS.map(({ topic, title }) => {
    const rows: MyDataRow[] = [];
    for (const slot of topics[topic] ?? []) {
      const metric = slot.kind === 'core' ? slot.metric : slot.kind === 'bp' ? BLOOD_PRESSURE : null;
      if (!metric) continue;
      const row = remaining.get(metric);
      if (row) rows.push(row);
      remaining.delete(metric);
    }
    if (topic === 'bloodTests') rows.push(...remaining.values(), ...labs);
    return <Readings key={topic} title={title} rows={rows}/>;
  })}</>;
}

function Measures({ screen: { myData: data, plan } }: { screen: Screen }) {
  const tiles = 'tiles' in plan ? plan.tiles : [];
  const e = data.egfr;
  const rows: PrintedRow[] = tiles.map(t => ({
    label: t.label, unit: t.unit, latest: { id: t.key, value: t.value, day: '' },
    previous: null, trend: [], target: null,
  }));
  if (e) rows.push({
    label: L.egfr + ' · ' + e.source, unit: e.unit, latest: { ...e, id: 'egfr' },
    previous: e.previous, trend: e.trend, target: null,
  });
  return <Readings title={L.measurements} rows={rows}/>;
}

function Medicines({ data, provider }: { data: Data; provider?: ReturnType<typeof medicationList> }) {
  const held = data.medicines.filter(m => m.summary);
  const active = data.supplements.active;
  return <>
    {!!held.length && <section><h2>{L.medicines}</h2>
      {held.map(m => <p key={m.key}><strong>{m.label}</strong> · {m.status === 'taking' && m.summary !== L.taking && L.taking + ' · '}{m.summary}</p>)}
    </section>}
    {provider && !!(provider.current.length || provider.past.length) && <section><h2>{L.provider}</h2>
      {([['current', L.current], ['past', L.past]] as const).map(([key, label]) => {
        const lines = provider[key].flat();
        return !!lines.length && <section key={label}><h3>{label}</h3>
          {lines.map(line => <p key={line.row.id}><strong>{line.displayName}</strong> · {
            [line.directions, line.kind, line.providerStatus, line.date, line.note].filter(Boolean).join(' · ')
          }</p>)}
        </section>;
      })}
    </section>}
    {!!active.length && <section><h2>{SUPPLEMENT_TEXT.title}</h2>
      {active.map(s => <p key={s.key}><strong>{s.name}</strong> {s.dose} {s.unit}</p>)}
    </section>}
  </>;
}

function ScreeningAnswers({ data }: { data: Data }) {
  const groups = new Set(data.screenings.flatMap(s => s.groups.map(g => g.id)));
  const forms = data.screenings.map(section => {
    const answers = section.groups.flatMap(group => {
      const entries = group.fields.flatMap(field => {
        if (field.kind === 'measurement' || !field.value) return [];
        const value = field.kind === 'choice' ? field.options.find(o => o.value === field.value)?.label : field.value;
        return [<p key={field.key}><strong>{field.label}</strong> {value ?? field.value}</p>];
      });
      if (!entries.length) return [];
      return [<section key={group.id}>{group.title && <h3>{group.title}</h3>}{entries}
        {group.notes.map(note => <p key={note}>{note}</p>)}</section>];
    });
    return !!answers.length && <section key={section.id}><h2>{section.title}</h2>{section.intro && <p>{section.intro}</p>}{answers}</section>;
  });
  // A current test can outlive its form. Never replace an open form's answers with older saved data.
  const history = (Object.keys(data.screeningHistory) as ScreeningTestId[]).map(id => {
    const { latest: test } = latestAndPast(data.screeningHistory[id]);
    if (!test || groups.has(id)) return null;
    return <section key={id}><h3>{ruleOf(id).title || SCREENING_TEXT.boneTitle}</h3>
      <p>{[test.methodLabel, test.dateLabel, test.resultLabel].filter(Boolean).join(' · ')}</p>
    </section>;
  });
  return <>{forms}{history}</>;
}

function Card({ item }: { item: Suggestion }) {
  return <article>
    <h3>{item.title}</h3><p>{item.description}</p>
    {!!item.ingredients?.length && <ul>{item.ingredients.map(s => <li key={s}>{s}</li>)}</ul>}
    {item.reason && <p>{item.reason}</p>}
    {!!item.guidelines?.length && <p>{item.guidelines.join(' · ')}</p>}
    <LibrarySources print fold={false} sources={item.references ?? []}/>
  </article>;
}

function RecordContents({ screen, provider }: { screen: Screen; provider?: ReturnType<typeof medicationList> }) {
  const { myData: data, plan } = screen;
  const sections = 'sections' in plan ? plan.sections : [];
  const views = 'screeningViews' in plan ? plan.screeningViews : [];
  const questions = plan.questions?.cards ?? [];
  const screening = sections.flatMap(s => s.cards.filter(c => c.category === 'screening').flatMap(c => c.suggestions));
  const general = sections.flatMap(section => {
    const items = section.cards.filter(c => c.category !== 'screening').flatMap(c => c.suggestions);
    return items.length ? [<section key={section.key}><h2>{section.title}</h2>
      {items.map(item => <Card item={item} key={item.id}/>)}</section>] : [];
  });
  return <>
    <Profile data={data}/>
    <Measurements data={data}/>
    <Measures screen={screen}/>
    <Medicines data={data} provider={provider}/>
    <ScreeningAnswers data={data}/>
    {screening.map(item => <Card key={item.id} item={item}/>)}
    {views.map(view => <section key={view.screening}>
      <h3>{view.label} · {ruleOf(view.screening).title || SCREENING_TEXT.boneTitle}</h3>
      {view.paragraphs.map(p => <p key={p}>{p}</p>)}
    </section>)}
    {!!(questions.length || general.length) && <div className="education">
      {questions.map(q => <article key={q.id}>
        <h2>{q.label}</h2><p>{q.lead}</p>{q.intro && <p>{q.intro}</p>}
        <ReadingText sections={q.sections.map(s => ({ heading: s.heading, pieces: pieces(s.blocks) }))}/>
        <LibrarySources print sources={q.sources} fold={q.foldSources}/>
      </article>)}
      {general}
    </div>}
  </>;
}

export function DoctorVisitReport({ read, children }: { read?: ReportReader; children: ReactNode }) {
  const now = new Date();
  const record = read?.(now);
  return <div className="health-results-panel hr-report" hidden>
    <h1>Your plan to discuss with your doctor</h1>
    <p>{L.date} {localDay(now)}</p>
    {record?.screen && <RecordContents screen={record.screen} provider={record.file ? medicationList(record.file, now.toISOString()) : undefined}/>}
    <footer>{children}</footer>
  </div>;
}
