// Draws buildVisitReport's model. The record screen and health-core choose all printed material.
import type { ReactNode } from 'react';
import { buildVisitReport, visitExtras, type VisitReport } from '@roadmap/health-core/visit-report';
import type { recordScreen, readableRecordSync } from '../lib/roadmap-data';
import { ReadingText } from './library/ReadingText';
import { LibrarySources } from './library/LibrarySources';

export type ReportReader = (now: Date) => {
  screen: ReturnType<typeof recordScreen>;
  file: ReturnType<typeof readableRecordSync>;
};
type Section = VisitReport['sections'][number];

function Trend({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const span = Math.max(...values) - min;
  const points = values.map((v, i) => [1 + 78 * i / (values.length - 1), span ? 21 - 20 * (v - min) / span : 11].join(','));
  return <svg viewBox="0 0 80 22"><polyline points={points.join(' ')} fill="none" stroke="currentColor"/></svg>;
}

function Readings({ table }: { table: NonNullable<Section['table']> }) {
  return <table>
    <colgroup><col/><col className="latest"/><col className="day"/>
      {table.previous && <col className="previous"/>}{table.trend && <col className="trend"/>}
    </colgroup>
    <thead><tr>{table.columns.map(label => <th key={label}>{label}</th>)}</tr></thead>
    {table.groups.map((group, i) => <tbody key={i}>
      {group.heading && <tr><th scope="rowgroup" colSpan={table.columns.length}>{group.heading}</th></tr>}
      {group.rows.map((row, j) => <tr key={j}>
        <th scope="row">{row.label}</th><td>{row.value}</td><td>{row.day}</td>
        {table.previous && <td>{row.previous}</td>}
        {table.trend && <td>{row.trend && <Trend values={row.trend}/>}</td>}
      </tr>)}
    </tbody>)}
  </table>;
}

function Blocks({ blocks }: Pick<Section, 'blocks'>) {
  return <>{blocks?.map(({ heading, lines, kind }, i) => <section key={i} className={kind}>
    {heading && <h3>{heading}</h3>}{lines.map((line, j) => <p key={j}>
      {typeof line === 'string' ? line : <><span className="label">{line.label}</span> {line.value}</>}
    </p>)}
  </section>)}</>;
}

function Card({ item, Heading }: { item: NonNullable<VisitReport['notice']>; Heading: 'h2' | 'h3' | 'h4' }) {
  return <article>
    <Heading>{item.title}</Heading><p>{item.description}</p>
    {!!item.ingredients.length && <ul>{item.ingredients.map(s => <li key={s}>{s}</li>)}</ul>}
    {item.reason && <p>{item.reason}</p>}
    {item.guidelines && <p>{item.guidelines}</p>}
    <LibrarySources print fold={false} sources={item.sources}/>
  </article>;
}

function Contents({ section }: { section: Section }) {
  return section.table ? <Readings table={section.table}/> : <section>
    {section.heading && <h2>{section.heading}</h2>}
    <Blocks blocks={section.blocks}/>
    {section.cards?.map((item, i) => <Card key={i} item={item} Heading={section.heading ? 'h3' : 'h2'}/>)}
    <Blocks blocks={section.notes}/>
  </section>;
}

export function DoctorVisitReport({ read, disclaimer, children }: {
  read?: ReportReader; disclaimer?: ReactNode; children: ReactNode;
}) {
  const now = new Date();
  const record = read?.(now);
  const { title, date, profile, notice, sections, reading } = buildVisitReport(record?.screen, visitExtras(record?.file, now));
  return <div className="health-results-panel hr-report" hidden>
    <h1>{title}</h1><p>{date}</p>
    {profile && <p>{profile}</p>}
    {disclaimer && <aside className="disclaimer">{disclaimer}</aside>}
    {notice && <Card item={notice} Heading="h2"/>}
    {sections.map((section, i) => <Contents key={i} section={section}/>)}
    {reading && <div className={reading.newPage ? 'education new-page' : 'education'}>
      <h2>{reading.heading}</h2>
      {reading.questions.map(q => <article key={q.heading}>
        <h2>{q.heading}</h2><p>{q.lead}</p>{q.intro && <p>{q.intro}</p>}
        <ReadingText print sections={q.sections}/>
        <LibrarySources print sources={q.sources} fold={false}/>
      </article>)}
      {reading.general.map(section => <section key={section.heading}>
        <h3>{section.heading}</h3>
        {section.cards.map((item, i) => <Card key={i} item={item} Heading="h4"/>)}
      </section>)}
    </div>}
    <footer>{children}</footer>
  </div>;
}
