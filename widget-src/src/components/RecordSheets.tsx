import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import { ReadingLink } from './library/ReadingLink';
import { Fragment, useId, type ReactNode } from 'react';
import type { ScreeningHistoryEntry } from '@roadmap/health-core/screening-history';
import { SCREENING_RULES } from '@roadmap/health-core/screening-rules';
import type { Suggestion } from '@roadmap/health-core/types';
import type { FormGroup, FormSection } from '@roadmap/health-core/input-form';
import { pieces } from '@roadmap/health-core/library/pieces';
import { monthYear } from '../lib/my-data-rows';
import { recordMedicineWrite, type MedicineRow, type MedicineStatus } from '@roadmap/health-core/record-medicine-rows';
import type { RecordMedicationSave } from '@roadmap/health-core/record-medication-form';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { useModalDialog } from '../lib/use-dialog';
import type { recordScreen } from '../lib/roadmap-data';
import { LibrarySources } from './library/LibrarySources';
import { ReadingText } from './library/ReadingText';
import { PlanCardList } from './PlanCards';
import type { FormSlots } from './MyHealth';
import type { PlanView } from './ResultsPanel';

type Screen = NonNullable<ReturnType<typeof recordScreen>>;
type Question = NonNullable<Screen['plan']['questions']>['cards'][number];
type Dose = { kind: 'empty' } | { kind: 'listed'; mg: number } | { kind: 'typed'; text: string } | { kind: 'unknown' };
type Medicine = { kind: 'medicine'; row: MedicineRow; status: MedicineStatus; drug: string | null; dose: Dose; opener: HTMLElement };
export type Sheet = { kind: 'closed' } | Medicine | { kind: 'released'; id: string; opener: HTMLElement } | { kind: 'question' | 'screening'; id: string; opener: HTMLElement };
type Action = Exclude<Sheet, Medicine | { kind: 'released' }> | { kind: 'open' | 'close' | 'drop' } | { kind: 'medicine'; row: MedicineRow; opener: HTMLElement }
  | { kind: 'status'; status: MedicineStatus } | { kind: 'drug'; drug: string } | { kind: 'dose'; dose: Dose };
export type Send = (event: Action) => void;

export function sheetTransition(state: Sheet, event: Action): Sheet {
  switch (event.kind) {
    case 'open': return state.kind === 'screening' ? { ...state, kind: 'released' } : state;
    case 'close': return state.kind === 'released' ? { ...state, kind: 'screening' } : state;
    case 'drop': return state.kind === 'released' ? { kind: 'closed' } : state;
    case 'question': case 'screening': case 'closed': return event;
    case 'medicine': {
      const { row } = event;
      const drug = row.choices.length === 1 ? row.choices[0].value : row.drug;
      const choice = row.choices.find(c => c.value === drug);
      const dose: Dose = row.dose == null ? row.status === 'taking' ? { kind: 'unknown' } : { kind: 'empty' }
        : choice?.doses.includes(row.dose) ? { kind: 'listed', mg: row.dose } : { kind: 'typed', text: String(row.dose) };
      return { ...event, status: row.status ?? 'taking', drug, dose };
    }
    case 'status': return state.kind === 'medicine' ? { ...state, status: event.status } : state;
    case 'drug': {
      if (state.kind !== 'medicine') return state;
      const choice = state.row.choices.find(c => c.value === event.drug);
      const dose = state.dose;
      // A dose the new medicine does not list goes; so does a held off-list dose of a fixed-dose class.
      const gone = dose.kind === 'listed' ? !choice?.doses.includes(dose.mg)
        : dose.kind === 'typed' && !state.row.typedDose && event.drug !== state.row.drug;
      return { ...state, drug: event.drug, dose: gone ? { kind: 'empty' } : dose };
    }
    case 'dose': return state.kind === 'medicine' ? { ...state, dose: event.dose } : state;
  }
}

function Dialog({ pageOpen, reading, title, opener, send, children, actions }: {
  pageOpen?: boolean; reading?: FormSlots['reading']; title: string; opener: HTMLElement; send: Send; children: ReactNode; actions?: ReactNode;
}) {
  const id = useId();
  const ref = useModalDialog(opener, { suspended: pageOpen });
  const close = () => send({ kind: 'closed' });
  return <dialog className="mh-sheet" ref={ref} aria-labelledby={id} onCancel={event => {
    if (!reading) return close();
    event.preventDefault();
    reading.back();
  }}>
    {reading?.reader}
    <div hidden={!!reading}>
      <div className="mh-settings-head">
        <h3 id={id} data-initial-focus tabIndex={-1}>{title}</h3>
        <button type="button" className="md-back" onClick={close}>{actions ? 'Cancel' : 'Done'}</button>
      </div>
      {children}
    </div>
    {actions}
  </dialog>;
}

export function Questions({ ids, cards, send }: { ids?: string[]; cards?: Question[]; send: Send }) {
  if (!ids?.length) return null;
  return <div className="section-card mh-rows-card">{ids.map(id => {
    const card = cards?.find(c => c.id === id);
    return card && <button key={id} type="button" className="mh-question-row" aria-haspopup="dialog"
      onClick={e => send({ kind: 'question', id, opener: e.currentTarget })}><span>{card.label}</span><span aria-hidden="true" className="mh-chevron"/></button>;
  })}</div>;
}

export function Medicines({ rows, send }: { rows: MedicineRow[]; send: Send }) {
  if (!rows.length) return null;
  return <div className="section-card mh-rows-card">
    <h4 className="mh-group-label">Medications</h4>
    {rows.map(row => <button type="button" key={row.key} className="mh-record-row" aria-haspopup="dialog"
      onClick={e => send({ kind: 'medicine', row, opener: e.currentTarget })}>
      <span>{row.label}</span><span className={row.summary ? 'mh-record-value' : 'mh-record-add'}>{row.summary ?? 'Add'}</span>
    </button>)}
  </div>;
}

const statuses = { taking: 'Taking', notTaking: 'Not taking', notTolerated: 'Not tolerated' };

function MedicineSheet({ state, send, save }: { state: Medicine; send: Send; save: (answer: RecordMedicationSave) => void }) {
  const { row, drug, dose, status, opener } = state;
  const choice = row.choices.find(c => c.value === drug);
  const needsDose = status === 'taking' && choice && (choice.doses.length > 0 || row.typedDose);
  const mg = dose.kind === 'typed' ? parseLocalisedNumber(dose.text) : dose.kind === 'listed' ? dose.mg : null;
  // A fixed list can hold a legacy dose. Validate the other fields with no new dose.
  const held = needsDose && !row.typedDose && dose.kind === 'typed';
  const answer = needsDose && (dose.kind === 'empty' || mg === undefined) ? null
    : recordMedicineWrite({ key: row.key, status, drug, dose: needsDose && !held ? mg ?? null : null });
  const actions = <button type="button" className="mh-ready-btn" disabled={!answer} onClick={() => {
    if (answer) { save(held ? { ...answer, doseValue: row.dose, doseUnit: 'mg' } : answer); send({ kind: 'closed' }); }
  }}>Save</button>;
  return <Dialog title={row.label} opener={opener} send={send} actions={actions}>
    <label className="health-field">Status
      <select value={status} onChange={e => send({ kind: 'status', status: e.target.value as MedicineStatus })}>
        {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    {status === 'taking' && row.choices.length > 1 && <label className="health-field">Medicine
      <select value={drug ?? ''} onChange={e => send({ kind: 'drug', drug: e.target.value })}>
        <option disabled value="">Add</option>
        {row.choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
    </label>}
    {needsDose && <label className="health-field">Dose
      <select value={dose.kind === 'listed' ? dose.mg : dose.kind} onChange={e => {
        const value = e.target.value;
        send({ kind: 'dose', dose: value === 'typed' ? { kind: 'typed', text: '' }
          : value === 'unknown' ? { kind: 'unknown' } : { kind: 'listed', mg: Number(value) } });
      }}>
        <option disabled value="empty">Add dose</option>
        {choice.doses.map(d => <option key={d} value={d}>{d} mg</option>)}
        {held && <option disabled value="typed">{row.dose} mg</option>}
        {row.typedDose && <option value="typed">Other</option>}
        <option value="unknown">Not sure</option>
      </select>
    </label>}
    {needsDose && dose.kind === 'typed' && row.typedDose && <label className="health-field">Dose <span>mg</span>
      <input inputMode="decimal" value={dose.text} onChange={e => send({ kind: 'dose', dose: { kind: 'typed', text: e.target.value } })}/>
    </label>}
  </Dialog>;
}

// The form carries pending answers. Use the current record entry only while
// it agrees with them, so a changed or cleared date never shows the old test.
function testLine(group: FormGroup, entry: ScreeningHistoryEntry, past: boolean) {
  const rule = SCREENING_RULES.find(r => r.id === group.id);
  const method = group.fields.find(f => 'key' in f && f.key === rule?.choice.key);
  const multiple = method?.kind === 'choice' && method.options.filter(o => o.value && o.value !== rule?.notStarted).length > 1;
  const month = monthYear(entry.date + '-01');
  const label = multiple ? entry.methodLabel : null;
  return [...(past ? [month, label] : [label, month]), entry.resultLabel].filter(Boolean).join(' · ');
}

function summary(group: FormGroup, screen: Screen) {
  const current = screen.myData.screeningHistory[group.id as keyof Screen['myData']['screeningHistory']]?.find(e => e.current);
  if (current) {
    const answer = (key: string) => {
      const field = group.fields.find(f => 'key' in f && f.key === key);
      return field && 'value' in field ? field.value : null;
    };
    const rule = SCREENING_RULES.find(r => r.id === group.id);
    if (rule && answer(rule.choice.key) === current.method && answer(group.id + '_last_date') === current.date
      && (answer(group.id + '_result') || null) === current.result) return testLine(group, current, false);
  }
  for (const field of group.fields) {
    if (field.kind === 'measurement' || !field.value) continue;
    if (field.kind === 'month') return monthYear(field.value.slice(0, 7) + '-01');
    if (field.kind === 'choice') return field.options.find(o => o.value === field.value)?.label;
    return field.value;
  }
  return undefined;
}

function authority(s: Suggestion) {
  return 'authority' in s && typeof s.authority === 'string' ? s.authority : null;
}

export function Screenings({ screen, plan, send }: { screen: Screen; plan: PlanView; send: Send }) {
  const { screeningNote, screenings } = screen.myData;
  if (screeningNote) return <p className="mh-screening-note">{screeningNote}</p>;
  // As the iPhone's rows: the test recorded under the name, the plan's line under that, "Add" alone on the right;
  // the section's intro under its card.
  return <>{screenings.map(section => <Fragment key={section.id}><div className="section-card mh-rows-card">
    {section.groups.map(group => {
      const first = plan.layout?.screenings.find(g => g.group === group.id)?.suggestions[0];
      const recorded = summary(group, screen);
      return <button key={group.id} type="button" className="mh-record-row" aria-haspopup="dialog"
        onClick={e => send({ kind: 'screening', id: group.id, opener: e.currentTarget })}>
        <span>{group.title || section.title}
          {recorded && <span className="mh-record-summary">{recorded}</span>}
          {first && <span className="md-row-meta">{[
            first.id.endsWith('-overdue') || first.id.endsWith('-upcoming') ? first.description : first.title, authority(first),
          ].filter(Boolean).join(' · ')}</span>}
        </span>
        {!recorded && <span className="mh-record-add">Add</span>}
      </button>;
    })}
  </div><p className="mh-card-foot">{section.intro}</p></Fragment>)}</>;
}

export function RecordSheet({ reading, state, send, screen, plan, save, fields }: Pick<FormSlots, 'reading'> & {
  state: Sheet; send: Send; screen: Screen; plan: PlanView; save: (answer: RecordMedicationSave) => void;
  fields: (section: FormSection) => ReactNode;
}) {
  if (state.kind === 'closed') return null;
  if (state.kind === 'medicine') return <MedicineSheet state={state} send={send} save={save}/>;
  const { id, opener } = state;
  if (state.kind === 'question') {
    const card = screen.plan.questions?.cards.find(c => c.id === id);
    return card && <Dialog reading={reading} title={card.label} opener={opener} send={send}>
      <article className="hr-library">
        <p className="hr-summary">{card.lead}</p>
        {card.intro && <p>{card.intro}</p>}
        <ReadingText sections={card.sections.map(s => ({ heading: s.heading, pieces: pieces(s.blocks) }))}/>
        <LibrarySources sources={card.sources} fold={card.foldSources}/>
      </article>
      <ReadingLink link={guideLink('question', id)}/>
    </Dialog>;
  }
  const section = screen.myData.screenings.find(s => s.groups.some(g => g.id === id));
  const group = section?.groups.find(g => g.id === id);
  if (!section || !group) return null;
  const suggestions = plan.layout?.screenings.find(g => g.group === id)?.suggestions ?? [];
  const view = 'sections' in screen.plan && screen.plan.screeningViews.find(v => v.screening === id);
  const past = Object.entries(screen.myData.screeningHistory).find(([key]) => key === id)?.[1].filter(entry => !entry.current);
  return <Dialog pageOpen={state.kind === 'released'} reading={reading} title={group.title || section.title} opener={opener} send={send}>
    <PlanCardList cards={suggestions.map(s => ({ ...s, suggestions: [s] }))} ids={suggestions.map((_, i) => 'mh-test-' + i)} plan={plan} shown/>
    {suggestions.map(s => authority(s) && <p key={s.id} className="md-row-meta">{authority(s)}</p>)}
    {fields({ ...section, groups: [group] })}
    {!!past?.length && <section><h4>Past tests</h4>
      {past.map(entry => <p key={entry.id}>{testLine(group, entry, true)}</p>)}
    </section>}
    {view && <section><h4>{view.label}</h4>{view.paragraphs.map(p => <p key={p}>{p}</p>)}</section>}
    <ReadingLink link={aboutPage(id)}/>
  </Dialog>;
}
