import { Chevron, Glyph } from './icons';
import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import { ReadingLink } from './library/ReadingLink';
import { Fragment, useId, type ReactNode, type Ref } from 'react';
import { screeningRowLine, screeningRowSummary, screeningTestSummary, type ScreeningRowSummary } from '@roadmap/health-core/screening-row';
import type { FormSection } from '@roadmap/health-core/input-form';
import { pieces } from '@roadmap/health-core/library/pieces';
import { typedTextError } from '@roadmap/health-core/cell-input';
import { parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { describedBy } from '../lib/aria';
import { monthYear } from '../lib/my-data-rows';
import { MEDICINE_ANSWER_REFUSED, recordMedicineWrite, type MedicineRow, type MedicineStatus } from '@roadmap/health-core/record-medicine-rows';
import type { RecordMedicationSave } from '@roadmap/health-core/record-medication-form';
import { medicineSheet, medicineSheetSave, sheetStart, sheetPickMedicine, type SheetAnswers, type SheetDose } from '@roadmap/health-core/record-medicine-sheet';
import { useModalDialog } from '../lib/use-dialog';
import type { recordScreen } from '../lib/roadmap-data';
import { LibrarySources } from './library/LibrarySources';
import { ReadingText } from './library/ReadingText';
import { PlanCardList } from './PlanCards';
import { inPackYears } from './ScreeningQuestions';
import type { FormSlots } from './MyHealth';
import type { PlanView } from './ResultsPanel';

type Screen = NonNullable<ReturnType<typeof recordScreen>>;
type Question = NonNullable<Screen['plan']['questions']>['cards'][number];
type Medicine = SheetAnswers & { kind: 'medicine'; row: MedicineRow; opener: HTMLElement };
export type Sheet = { kind: 'closed' } | Medicine | { kind: 'released'; id: string; opener: HTMLElement } | { kind: 'question' | 'screening'; id: string; opener: HTMLElement };
type Action = Exclude<Sheet, Medicine | { kind: 'released' }> | { kind: 'open' | 'close' | 'drop' } | { kind: 'medicine'; row: MedicineRow; opener: HTMLElement }
  | { kind: 'status'; status: MedicineStatus } | { kind: 'drug'; drug: string } | { kind: 'dose'; dose: SheetDose };
export type Send = (event: Action) => void;

export function sheetTransition(state: Sheet, event: Action): Sheet {
  switch (event.kind) {
    case 'open': return state.kind === 'screening' ? { ...state, kind: 'released' } : state;
    case 'close': return state.kind === 'released' ? { ...state, kind: 'screening' } : state;
    case 'drop': return { kind: 'closed' };
    case 'question': case 'screening': case 'closed': return event;
    case 'medicine': return { ...event, ...sheetStart(event.row) };
    case 'status': return state.kind === 'medicine' ? { ...state, status: event.status } : state;
    case 'drug': return state.kind === 'medicine' ? { ...state, ...sheetPickMedicine(state.row, state, event.drug) } : state;
    case 'dose': return state.kind === 'medicine' ? { ...state, dose: event.dose } : state;
  }
}

function Dialog({ pageOpen, reading, title, opener, send, children, actions }: {
  pageOpen?: boolean; reading?: FormSlots['reading']; title: string; opener: HTMLElement; send: Send; children: ReactNode; actions?: ReactNode;
}) {
  const id = useId();
  const ref = useModalDialog(opener, { suspended: pageOpen });
  const close = () => send({ kind: 'closed' });
  return <dialog className="mh-sheet" ref={ref} aria-labelledby={id} onClose={event => {
    if (!pageOpen && !event.currentTarget.open) close();
  }} onCancel={event => {
    event.preventDefault();
    if (reading) reading.back();
    else close();
  }}>
    {reading?.reader}
    <div hidden={!!reading}>
      <div className="mh-settings-head">
        <h3 id={id} data-initial-focus tabIndex={-1}>{title}</h3>
        <button type="button" className="md-back" onClick={close}
          // Saving on the press would grow the sheet and move this button before the click lands.
          onMouseDown={e => { if (inPackYears(document.activeElement)) e.preventDefault(); }}>{actions ? 'Cancel' : 'Done'}</button>
      </div>
      {children}
    </div>
    {actions}
  </dialog>;
}

export function Questions({ ids, cards, send, inline }: { inline?: boolean; ids?: string[]; cards?: Question[]; send: Send }) {
  return <>{ids?.map(id => {
    const card = cards?.find(c => c.id === id);
    return card && <div key={id} className={inline ? 'mh-inline-question' : 'section-card mh-rows-card'}><button type="button" className="mh-question-row" aria-haspopup="dialog"
      onClick={e => send({ kind: 'question', id, opener: e.currentTarget })}><span>{card.label}</span><Chevron/></button></div>;
  })}</>;
}

export function Medicines({ rows, send }: { rows: MedicineRow[]; send: Send }) {
  if (!rows.length) return null;
  return <div className="section-card mh-rows-card">
    <h4 className="mh-group-label"><Glyph name="pills" size={13}/>Medications</h4>
    {rows.map(row => <button type="button" key={row.key} className="mh-record-row" aria-haspopup="dialog"
      onClick={e => send({ kind: 'medicine', row, opener: e.currentTarget })}>
      <span>{row.label}</span><span className={row.summary ? 'mh-record-value' : 'mh-record-add'}>{row.summary ?? 'Add'}</span>
    </button>)}
  </div>;
}

const statuses = { taking: 'Taking', notTaking: 'Not taking', notTolerated: 'Not tolerated' };

export function medicineDecision(state: Medicine) {
  const sheet = medicineSheet(state.row, state);
  const next = medicineSheetSave(state.row, state);
  return { ...sheet, write: next.kind === 'close' ? 'unchanged' as const : next.kind === 'write' ? recordMedicineWrite(next.answer) : null };
}

/** Why Save waits on a typed dose. A negative number gets the words about signs. */
function typedDoseError({ dose }: Medicine, write: unknown): string | null {
  if (write || dose?.kind !== 'typed' || !dose.text.trim()) return null;
  const mg = parseLocalisedNumber(dose.text);
  return mg === undefined || mg < 0 ? typedTextError(dose.text) : MEDICINE_ANSWER_REFUSED;
}

function MedicineSheet({ state, send, save }: { state: Medicine; send: Send; save: (answer: RecordMedicationSave) => void }) {
  const { row, drug, dose, status, opener } = state;
  const { layout, choice, write } = medicineDecision(state);
  const errorId = useId();
  const error = typedDoseError(state, write);
  const actions = <button type="button" className="mh-ready-btn" disabled={!write} onClick={() => {
    if (write && write !== 'unchanged') save(write);
    send({ kind: 'closed' });
  }}>Save</button>;
  return <Dialog title={row.label} opener={opener} send={send} actions={actions}>
    <label className="health-field">Status
      <select value={status} onChange={e => send({ kind: 'status', status: e.target.value as MedicineStatus })}>
        {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    {layout.medicine && <label className="health-field">Medicine
      <select value={drug ?? ''} onChange={e => send({ kind: 'drug', drug: e.target.value })}>
        <option disabled value="">Add</option>
        {row.choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
    </label>}
    {layout.dose && dose?.kind === 'held' && <span className="mh-record-value">{dose.mg} {row.doseUnit ?? 'mg'}</span>}
    {layout.dose && choice && <label className="health-field">Dose
      <select value={dose?.kind === 'listed' ? dose.mg : dose?.kind === 'notSure' ? 'unknown' : dose?.kind ?? 'empty'} onChange={e => {
        const value = e.target.value;
        send({ kind: 'dose', dose: value === 'typed' ? { kind: 'typed', text: '' }
          : value === 'unknown' ? { kind: 'notSure' } : { kind: 'listed', mg: Number(value) } });
      }}>
        <option disabled value="empty">Add dose</option>
        {choice.doses.map(d => <option key={d} value={d}>{d} mg</option>)}
        {dose?.kind === 'held' && <option disabled value="held">Keep recorded dose</option>}
        {row.typedDose && <option value="typed">Other</option>}
        <option value="unknown">Not sure</option>
      </select>
    </label>}
    {layout.dose && dose?.kind === 'typed' && <label className="health-field">Dose <span>mg</span>
      <input inputMode="decimal" value={dose.text} aria-invalid={!!error || undefined} aria-describedby={describedBy(error && errorId)}
        onChange={e => send({ kind: 'dose', dose: { kind: 'typed', text: e.target.value } })}/>
    </label>}
    {error && <span className="error-message" id={errorId} role="alert">{error}</span>}
  </Dialog>;
}

function summaryText(summary: ScreeningRowSummary) {
  if (!summary) return null;
  if (summary.kind === 'answer') return summary.valueKind === 'month' ? monthYear(summary.value + '-01') : summary.value;
  return summary.parts.map(part => part === summary.month ? monthYear(part + '-01') : part).join(' · ');
}

export function Screenings({ screen, plan, send, dueRow }: { dueRow?: Ref<HTMLButtonElement>; screen: Screen; plan: PlanView; send: Send }) {
  const { screeningNote, screenings } = screen.myData;
  if (screeningNote) return <p className="mh-screening-note">{screeningNote}</p>;
  // As the iPhone's rows: the test recorded under the name, the plan's line under that, "Add" alone on the right;
  // the section's intro under its card.
  return <>{screenings.map(section => <Fragment key={section.id}><div className="section-card mh-rows-card">
    {section.groups.map(group => {
      const first = plan.layout?.screenings.find(g => g.group === group.id)?.suggestions[0];
      const line = first && screeningRowLine(first);
      const due = screen.myData.testDates?.[group.id];
      const history = screen.myData.screeningHistory;
      const recorded = summaryText(screeningRowSummary(group, history[group.id as keyof typeof history] ?? [], group.fields));
      return <button ref={group.id === screen.myData.firstDue?.id ? dueRow : null} key={group.id} type="button" className="mh-record-row" aria-haspopup="dialog"
        onClick={e => send({ kind: 'screening', id: group.id, opener: e.currentTarget })}>
        <span>{group.title || section.title}
          {due && <span className="md-row-meta">{due}</span>}
          {recorded && <span className="mh-record-summary">{recorded}</span>}
          {line && <span className="md-row-meta">{[line.text, line.authority].filter(Boolean).join(' · ')}</span>}
        </span>
        {!recorded && <span className="mh-record-add">Add</span>}
      </button>;
    })}
  </div><p className="mh-card-foot">{section.intro}</p></Fragment>)}</>;
}

export function RecordSheet({ reading, state, send, screen, plan, save, fields }: Pick<FormSlots, 'reading'> & {
  state: Sheet; send: Send; screen: Screen; plan: PlanView; save: (answer: RecordMedicationSave) => void;
  fields: (section: FormSection, psaDue?: string) => ReactNode;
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
    {fields({ ...section, groups: [group] }, screen.myData.testDates?.psa)}
    <PlanCardList cards={suggestions.map(s => ({ ...s, suggestions: [s] }))} ids={suggestions.map((_, i) => 'mh-test-' + i)} plan={plan} shown/>
    {suggestions.map(s => {
      const { authority } = screeningRowLine(s);
      return authority && <p key={s.id} className="md-row-meta">{authority}</p>;
    })}
    {!!past?.length && <section><h4>Past tests</h4>
      {past.map(entry => <p key={entry.id}>{summaryText(screeningTestSummary(group, entry, true))}</p>)}
    </section>}
    {view && <section><h4>{view.label}</h4>{view.paragraphs.map(p => <p key={p}>{p}</p>)}</section>}
    <ReadingLink link={aboutPage(id)}/>
  </Dialog>;
}
