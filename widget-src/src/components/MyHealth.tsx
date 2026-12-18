// My health (US-62 phase 5): the iPhone's one tab of numbers and plan, by topic
// (US-73). The onboarding's form first; then the PDF box, the pills, the banner, the topics in
// health-core's order (TOPICS) with their rows, questions and the plan's cards,
// the desktop section list, the documents and the foot; the settings behind the
// person button on desktop, in the Account tab on a phone (AC34). The form's parts come from InputPanel (`FormSlots`); the plan's
// from usePlanView.
import { Fragment, memo, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { byNewestDocument, DOCUMENT_TYPE_LABELS } from '@roadmap/health-core/document-path';
import { isLabArchiveDocument, type DocumentView } from '@roadmap/health-core/document-save';
import { TOPICS, type TopicId } from '@roadmap/health-core/plan-sections';
import { medicationList } from '@roadmap/health-core/health-records-medications';
import { readableRecordSync } from '../lib/roadmap-data';
import { planTopics, type PlanTopic, type TopicQuestions } from '@roadmap/health-core/plan-topics';
import type { UsSuggestion } from '@roadmap/health-core/us-products';
import { UPLOAD_LABS_PLACEMENTS } from '@roadmap/health-core/product-events';
import type { UploadOpen } from './UploadModal';
import { UPLOAD_INTENT } from '../lib/upload-loader';
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { StatTile } from '@roadmap/health-core/stat-tiles';
import { DocumentLightbox } from './DocumentLightbox';
import { formatDocumentDate } from '../lib/document-format';
import type { ApiLabValue } from '../lib/api-types';
import { revealAndFocus, topMargin } from '../lib/reveal';
import { trackProductEvent } from '../lib/server-api';
import { observeVisibility } from '../lib/observe-visibility';
import { MetricRows, TopicHeading, rowModels, type RowContext, type RowModel } from './MyDataRows';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';
import { PlanCardList, PlanEmptyPreview, QuickStats, RowSuggestions } from './PlanCards';
import type { PlanView } from './ResultsPanel';
import { SettingsSheet } from './SettingsSheet';
import { GuestContext } from '../lib/storage-notice';
import { getChatHistory, hasChatHistoryLayer } from '../lib/chat-history-access';
import { CHAT_HELD_START, offersDelete, transition as chatHeldTransition } from '../lib/chat-held-machine';
import { SectionNav } from './SectionNav';
import type { DerivedSeries } from '../storage/roadmap-store';

/** Where the plan's suggestions sit on the form's questions (US-62 AC20). */
export interface Placement {
  /** A medicine question's suggestions; one control may answer two keys (a drug and its dose). */
  on(...keys: string[]): ReactNode;
  /** A screening test's suggestions, their text as the line. */
  in(group: string): ReactNode;
  /** A group's note, unless a suggestion in the group already says it (prostate's). */
  noteShown(group: string, note: string): boolean;
}

/** What the form (InputPanel) hands My health: its parts, its rows' data and its value page. */
export interface FormSlots {
  panelRef: RefObject<HTMLDivElement>;
  messages: ReactNode;
  aboutCard: ReactNode;
  aboutYouLow: boolean;
  unitPill: ReactNode;
  fullForm: boolean;
  planReady: boolean;
  pageOpen: boolean;
  guidesRow?: ReactNode;
  renderPage: (tiles: StatTile[]) => ReactNode;
  rows: { ctx: RowContext; open: (s: ValueSubject, from?: Element) => void; vitals: ApiMeasurement[]; blood: ApiMeasurement[]; labs: ApiLabValue[]; withoutWeight: boolean };
  vitalsCue: ReactNode;
  bloodCue: ReactNode;
  tableShown: boolean;
  showTable: (open: boolean) => void;
  table: ReactNode;
  addTest: ReactNode;
  weightMedications: (place: Placement) => ReactNode;
  lipidMedications: (place: Placement) => ReactNode;
  screening: (place: Placement) => ReactNode;
  boneDensity: (place: Placement) => ReactNode;
  supplements: () => ReactNode;
}

export interface MyHealthProps {
  form: FormSlots;
  plan: PlanView;
  /** The plan's tiles: under the onboarding, and on their rows' pages (US-62 AC25, AC26). */
  tiles: StatTile[];
  /** The worked-out rows' series: waist-to-height and eGFR (US-62 AC21). */
  series: DerivedSeries;
  /** The day and source of the plan's eGFR, for its row; null without one. */
  egfrCurrent: { day: string; source: 'lab' | 'calculated' } | null;
  /** US-09 AC30: the storage button, on the title line (US-62 AC24). */
  storageBar?: ReactNode;
  personButton?: ReactNode;
  /** Drawn here on a phone only, where the storage button is in Account: US-01 AC5's alert, and
   *  US-09 AC30's reconnect or waiting save (`syncAlert`). On desktop the storage button says them. */
  saveAlert?: ReactNode;
  syncAlert?: ReactNode;
  settingsOpen: boolean;
  onSettingsClose: () => void;
  /** A phone's Account tab panel (US-62 AC34): Settings are drawn there, kept mounted, with the
   *  storage state on their title line, and My health's title line holds no controls. Null until
   *  it mounts; undefined on desktop, where Settings take My health's place. */
  settingsHost?: HTMLElement | null;
  /** Settings' parts after About you and units: the reminders (none for a known minor), where the
   *  record lives (US-09; first, under the title, for a phone's true guest, AC34) and Delete all my data. */
  reminders?: ReactNode;
  storageCard?: ReactNode;
  onDelete: () => void;
  /** The page holds a record, or its first read failed: Delete all my data shows. Without one, a stored
   *  conversation still shows it (read when Settings open); a truly empty visitor sees none (US-11 AC10, H114). */
  recordHeld?: boolean;
  isDeleting?: boolean;
  /** A guest's storage card shows at the foot while Settings are shut; a connected one waits
   *  there hidden, so the picker it hosts still opens from every way in (US-09 AC13). */
  storageAtFoot?: boolean;
  /** The topics' container: `results_viewed` watches it (US-62 AC5). */
  sectionsRef?: RefObject<HTMLDivElement>;
  healthDocuments?: DocumentView[];
  onDocumentDeleted?: (docId: string) => void;
  setShowUploadModal?: (open: UploadOpen) => void;
  /** US-62 AC31: set while "Your plan is ready." shows; its Got it calls it. */
  onPlanReadyDismiss?: () => void;
  /** The page's title and "Your plan is ready."'s heading: HealthTool moves the focus to them (US-62 AC24, AC25, AC31). */
  titleRef?: RefObject<HTMLHeadingElement>;
  readyTitleRef?: RefObject<HTMLHeadingElement>;
}

/** The phone's jump pills (US-62 AC17): ids only, their words TOPICS'. */
const PILLS: readonly TopicId[] = ['bloodTests', 'cholesterol', 'supplements'];
const titleOf = (id: TopicId) => TOPICS.find(t => t.topic === id)!.title;

/** App Review 1.4.1 (US-73 AC13), the iPhone's `EducationNote.myHealth`. Words: Brad, 2026-11-15.
 *  Desktop: on the title's row, after it; a phone: under the (hidden) title. */
const EDUCATION_LINE = 'For education, not medical advice. Always talk to your doctor.';

const RowsCard = memo(function RowsCard({ rows, onOpen, extra }: { rows: Array<RowModel | null>; onOpen: (s: ValueSubject, from?: Element) => void; extra?: ReactNode }) {
  return (
    <div className="section-card mh-rows-card">
      <MetricRows rows={rows.filter((r): r is RowModel => r !== null)} onOpen={onOpen}/>
      {extra}
    </div>
  );
});

function ProviderMedicineCard() {
  const file = readableRecordSync();
  if (!file) return null;
  const { current, past } = medicationList(file, new Date().toISOString());
  if (!current.length && !past.length) return null;

  const section = (title: string, groups: typeof current) => groups.length > 0 && (
    <>
      <h5 className="mh-group-label">{title}</h5>
      <ul className="md-rows">
        {groups.map(group => (
          <li className="provider-medicines" key={group[0].group}>
            {group.map(line => (
              <div className="md-row-name" key={line.row.id}>
                <strong className="md-row-label">{line.displayName}</strong>
                <span>{line.directions}</span>
                <span className="md-row-meta">{line.kind} · {line.providerStatus}</span>
                <span className="md-row-meta">{line.date}</span>
                {line.note && <strong>{line.note}</strong>}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </>
  );
  return (
    <div className="section-card">
      <section className="health-section">
        <h4 className="mh-group-label">From Health Records</h4>
        <p className="health-section-desc">Imported by the Health Roadmap iPhone app. Review them there.</p>
        {section('Current', current)}
        {section('Past', past)}
      </section>
    </div>
  );
}

export function MyHealth({ form, plan, tiles, series, egfrCurrent, storageBar, personButton, saveAlert, syncAlert, settingsOpen, onSettingsClose, settingsHost, reminders, storageCard, onDelete, recordHeld, isDeleting, storageAtFoot,
  sectionsRef, healthDocuments, onDocumentDeleted, setShowUploadModal, onPlanReadyDismiss, titleRef, readyTitleRef }: MyHealthProps) {
  // The form's row opener changes every render; the rows take a stable one, so memo'd rows stay put.
  const openRef = useRef(form.rows.open);
  openRef.current = form.rows.open;
  const onOpen = useCallback((s: ValueSubject, from?: Element) => openRef.current(s, from), []);

  const { ctx, vitals, blood, labs: labValues, withoutWeight } = form.rows;
  // What My health draws is health-core's (US-62 AC39, AC40); the web has no device health source.
  const note = plan.forms.screeningNote;
  const layout = useMemo(() => planTopics(plan.sections, plan.forms, {
    formFull: form.fullForm, derived: { whtr: series.whtr.length > 0, nonHdl: tiles.some(t => t.key === 'nonHdl'), egfr: tiles.some(t => t.key === 'egfr') && !!egfrCurrent },
    weightAskedWithHeight: withoutWeight, labValues, deviceHealth: false, screeningNote: note !== null,
  }), [plan.sections, plan.forms, form.fullForm, series, tiles, egfrCurrent, withoutWeight, labValues, note]);
  // Before the form is full no topic and no card shows (US-07 AC3; Brad 2026-11-26: the cards come at the onboarding's end).
  const topics = layout.kind === 'topics' ? layout.topics : [];
  // Rows (US-62 AC21), worked out only when their data changes (one long page, 40+ labs).
  const rowsOf = useMemo(() => {
    const model = rowModels({ ctx, vitals, blood, labs: labValues, tiles, series, egfrCurrent });
    return new Map(topics.map(t => [t.topic, t.rows.map(model)]));
  }, [topics, ctx, vitals, blood, labValues, tiles, series, egfrCurrent]);

  const placedMedicines = useMemo(() => new Map(topics.flatMap(t => t.medicines).map(m => [m.key, m.suggestions])), [topics]);
  const placedScreenings = useMemo(() => new Map(topics.flatMap(t => t.screenings).map(g => [g.group, g.suggestions])), [topics]);
  const place: Placement = {
    on: (...keys) => {
      const suggestions = keys.flatMap(key => placedMedicines.get(key) ?? []);
      return suggestions.length > 0 && <RowSuggestions suggestions={suggestions} highlights={plan.highlights}/>;
    },
    in: group => {
      const suggestions = placedScreenings.get(group) ?? [];
      return suggestions.length > 0 && <RowSuggestions suggestions={suggestions} highlights={plan.highlights} describes/>;
    },
    noteShown: (group, note) => !(placedScreenings.get(group) ?? []).some(s => s.description.includes(note)),
  };

  const jump = (id: string) => revealAndFocus(document.getElementById(`mh-topic-${id}`), 'start');
  const toUrgent = () => revealAndFocus(plan.urgent && document.getElementById(plan.urgent.cardId), 'center');

  const questionsOf = (q: TopicQuestions | null) => (q === 'weight-medications' ? form.weightMedications(place) : q === 'lipid-medications' ? form.lipidMedications(place)
    : q === 'supplements' ? form.supplements() : q !== 'cancer-screening' ? null
    // Where no screening question applies, the note in their place (US-62 AC41, the iPhone's words and place).
    : note ? <p className="mh-screening-note">{note}</p> : <>{form.screening(place)}{form.boneDensity(place)}</>);
  /** A topic: its heading, its urgent cards over its rows, its rows (Cancer screening's are its questions or its note), its other cards, then its questions. */
  const topicSection = ({ topic: id, ...t }: PlanTopic<UsSuggestion>) => {
    const rows = rowsOf.get(id) ?? [];
    const questions = questionsOf(t.questions);
    const ids = plan.cardIds.get(id);
    // "Upload labs" on the right of three headings (US-73 AC14, Brad's words 2026-11-23), naming its heading.
    const placement = UPLOAD_LABS_PLACEMENTS.find(word => word === id);
    const upload = placement && setShowUploadModal && (
      <button type="button" className="mh-head-text-btn" {...UPLOAD_INTENT} onClick={e => { trackProductEvent('upload_labs_opened', { placement }); setShowUploadModal({ opener: e.currentTarget }); }}>Upload labs</button>
    );
    return (
      <section key={id} className="mh-topic" data-topic={id} aria-labelledby={`mh-topic-${id}`} ref={id === 'supplements' ? plan.supplementsRef : undefined}>
        <TopicHeading title={t.title} icon={id} id={`mh-topic-${id}`} action={upload}/>
        {t.urgent.length > 0 && <PlanCardList cards={t.urgent} ids={ids?.urgent ?? []} plan={plan}/>}
        {id === 'bloodTests' ? (
          <div className="section-card section-card--bt mh-rows-card">
            {!form.tableShown && (
              <div className="md-section">
                <MetricRows rows={rows.filter((r): r is RowModel => r !== null)} onOpen={onOpen}/>
                {form.bloodCue}
                {form.addTest && <div className="mh-add-test">{form.addTest}</div>}
                <div className="md-foot">
                  <button type="button" className="md-foot-btn" onClick={() => form.showTable(true)}>All results as a table</button>
                </div>
              </div>
            )}
            {form.table}
          </div>
        ) : t.questions === 'cancer-screening' ? questions : rows.length > 0 && <RowsCard rows={rows} onOpen={onOpen} extra={id === 'weight' ? form.vitalsCue : undefined}/>}
        {t.cards.length > 0 && <PlanCardList cards={t.cards} ids={ids?.others ?? []} plan={plan}/>}
        {t.ownershipLine && <p className="us-ownership no-print">{t.ownershipLine}</p>}
        {t.questions !== 'cancer-screening' && questions}
      </section>
    );
  };
  // Scan results and letters; blood-test reports are left out, their values are the rows (US-62 AC33).
  const documents = (healthDocuments ?? []).filter(d => !isLabArchiveDocument(d));
  const navTopics = [...topics.map(t => ({ id: t.topic as string, title: t.title, urgent: t.urgent.length > 0 })),
    ...(documents.length > 0 ? [{ id: 'documents', title: 'Documents', urgent: false }] : [])];

  const inTab = settingsHost !== undefined;
  const guest = useContext(GuestContext);
  // Chat history opens lazily (lib/chat-history-access.ts): read only while Settings show with no record held.
  // Until the read answers that none is held, Delete is offered (US-11 AC16); no history layer holds none.
  const [chatHeld, sendChatHeld] = useReducer(chatHeldTransition, CHAT_HELD_START);
  useEffect(() => {
    if (!settingsOpen || recordHeld) return;
    const read = Symbol('chat-held read');
    sendChatHeld({ type: 'read-began', read });
    const answer = hasChatHistoryLayer() ? getChatHistory().then(chat => chat?.listConversations().length ?? null) : Promise.resolve(0);
    void answer.then(conversations => sendChatHeld({ type: 'read-answered', read, conversations }));
    return () => sendChatHeld({ type: 'read-ended' }); // read again at each open: no answer from before an erase
  }, [settingsOpen, recordHeld]);
  // Where the record lives (US-09), while Settings show (one card, one picker). A phone's true
  // guest gets it first, under the Account title (US-62 AC34); a reconnect keeps it low, its title
  // line already holds the reconnect. Keyed, a defensive guard: connecting reloads the page.
  const storage = settingsOpen && storageCard ? <Fragment key="storage">{storageCard}</Fragment> : null;
  const storageFirst = inTab && guest;
  const settingsParts = [
    storageFirst && storage,
    form.aboutYouLow ? <Fragment key="about">{form.aboutCard}</Fragment> : (
      <div key="about" className="section-card">
        <div className="basic-info-units">
          <span className="basic-info-units-label">Units</span>
          {form.unitPill}
        </div>
      </div>
    ),
    <Fragment key="reminders">{reminders}</Fragment>,
    !storageFirst && storage,
    (recordHeld || offersDelete(chatHeld)) && (
      <DeleteData key="delete" onDelete={onDelete} isDeleting={isDeleting}/>
    ),
  ];
  const title = <h2 ref={titleRef} className="mh-title" tabIndex={-1}>My health</h2>;
  // Desktop: the doctor line on the title's row (Brad 2026-11-23); a phone: under it, as before (US-73 AC13).
  const education = <p className="mh-education">{EDUCATION_LINE}</p>;
  return (
    <div ref={form.panelRef} className={`health-input-panel mh-page${form.pageOpen || settingsOpen ? ' md-page-open' : ''}`}>
      <div className="mh-header">
        {inTab ? title : <div className="mh-heading">{title}{education}</div>}
        {!inTab && (personButton || storageBar) && <div className="mh-header-actions">{storageBar}{personButton}</div>}
        {inTab && <>{saveAlert}{syncAlert}</>}
      </div>
      {inTab && education}
      {inTab
        ? settingsHost && createPortal(<SettingsSheet action={storageBar}>{settingsParts}</SettingsSheet>, settingsHost)
        : settingsOpen && <SettingsSheet onClose={onSettingsClose}>{settingsParts}</SettingsSheet>}
      {/* Settings cover an open value page; it stays mounted, so its typing waits (US-62 AC10). */}
      <div className="mh-page-host" hidden={settingsOpen}>{form.renderPage(tiles)}</div>
      {form.messages}
      {/* Where Starting info was, once the onboarding ends here (US-62 AC31). */}
      {onPlanReadyDismiss && <PlanReadyCard onDismiss={onPlanReadyDismiss} settled={form.aboutYouLow} titleRef={readyTitleRef}/>}
      {/* The onboarding, as before, until About you goes low (US-62 AC25); then About you sits in Settings. */}
      {!form.aboutYouLow && form.aboutCard}
      {/* Under the onboarding, the plan's tiles as they come (US-62 AC13, AC25); with no plan yet, what it will look like. */}
      {!form.planReady ? <PlanEmptyPreview/> : !form.aboutYouLow && <QuickStats tiles={tiles}/>}
      {form.fullForm && (
        // Desktop: the section list beside the topics (US-62 AC27); a phone: the three pills under the title.
        <div className="mh-sections" ref={sectionsRef}>
          <SectionNav topics={navTopics} onJump={jump}/>
          <div className="mh-topics">
            {/* The PDF box above the pills (Brad 2026-11-09); on desktop, atop the topics. */}
            {plan.pdf}
            <div className="mh-pills no-print">
              {PILLS.map(id => <button key={id} type="button" className="mh-pill" onClick={() => jump(id)}>{titleOf(id)}</button>)}
            </div>
            {plan.urgent && (
              <button type="button" className="mh-banner" onClick={toUrgent}>
                <svg className="mh-banner-icon" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
                  <circle cx="10" cy="10" r="8.5" fill="none" stroke="currentColor" strokeWidth="1.8"/>
                  <path d="M10 5.5v5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/>
                  <circle cx="10" cy="14.2" r="1.1" fill="currentColor"/>
                </svg>
                Needs attention: {plan.urgent.title}
              </button>
            )}
            {topics.map(topicSection)}
            {/* In the topics' column, so the desktop list beside it reaches it (US-62 AC33). */}
            {documents.length > 0 && <HealthRecordsSection documents={documents} onDeleted={onDocumentDeleted} />}
            <ProviderMedicineCard/>
          </div>
        </div>
      )}
      {!form.fullForm && documents.length > 0 && <HealthRecordsSection documents={documents} onDeleted={onDocumentDeleted} />}
      {!settingsOpen && storageCard && <div className="mh-foot-storage" hidden={!storageAtFoot}>{storageCard}</div>}
      {!form.fullForm && plan.pdf}
      {form.guidesRow}
      {plan.foot}
      {plan.report}
    </div>
  );
}

/** "Your plan is ready." (US-62 AC31, Brad's words): shown once the onboarding ends in this tab,
 *  until Got it. Once Starting info has gone (`settled`), it scrolls only if it is out of view. */
function PlanReadyCard({ onDismiss, settled, titleRef }: { onDismiss: () => void; settled: boolean; titleRef?: RefObject<HTMLHeadingElement> }) {
  const ref = useRef<HTMLElement>(null);
  // Counted once it is on screen: never in a hidden tab (a phone on Chat), never scrolled off.
  useEffect(() => {
    const card = ref.current;
    if (!card) return;
    let stop = () => {};
    stop = observeVisibility(card, visible => { if (visible) { trackProductEvent('plan_ready_shown'); stop(); } });
    return () => stop();
  }, []);
  useEffect(() => {
    const card = ref.current;
    if (!settled || !card) return;
    card.style.scrollMarginTop = topMargin(card);
    card.scrollIntoView?.({ behavior: 'instant', block: 'nearest' });
  }, [settled]);
  return (
    <section ref={ref} className="section-card mh-ready" aria-labelledby="mh-ready-title">
      <h3 ref={titleRef} id="mh-ready-title" className="mh-ready-title" tabIndex={-1}>Your plan is ready.</h3>
      <p className="mh-ready-text">
        Each section below shows where you stand and one next step to discuss with your doctor. Add more numbers,
        like blood pressure or blood tests, and the suggestions get more specific.
      </p>
      <button type="button" className="mh-ready-btn" onClick={onDismiss}>Got it</button>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Health Records (scan results, clinic letters, etc.) — raw data display
// ---------------------------------------------------------------------------

function HealthRecordsSection({ documents, onDeleted }: { documents: DocumentView[]; onDeleted?: (docId: string) => void }) {
  // The row clicked rides along: the viewer gives it the focus back on close (US-14 AC15).
  const [selected, setSelected] = useState<{ doc: DocumentView; opener: HTMLElement } | null>(null);

  // Handed only what it lists: blood-test reports are left out by My health (their values are the rows).
  const scanResults = documents.filter(d => d.documentType === 'scan_result');
  const otherDocs = documents.filter(d => d.documentType !== 'scan_result');
  // The first heading is the area's anchor, which the desktop section list jumps to (US-62 AC33).
  const anchor = { id: 'mh-topic-documents', tabIndex: -1 };

  return (
    <>
      {scanResults.length > 0 && (
        <section className="health-records-section">
          <h3 className="results-section-title" {...anchor}>Scan Results</h3>
          <div className="health-records-list">
            {[...scanResults].sort(byNewestDocument).map(doc => (
              <button
                key={doc.id}
                className="health-record-item"
                onClick={(e) => setSelected({ doc, opener: e.currentTarget })}
              >
                <span className="health-record-date">{formatDocumentDate(doc.documentDate)}</span>
                <span className="health-record-title">{doc.title}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {otherDocs.length > 0 && (
        <section className="health-records-section">
          <h3 className="results-section-title" {...(scanResults.length > 0 ? {} : anchor)}>Documents</h3>
          <div className="health-records-list">
            {[...otherDocs].sort(byNewestDocument).map(doc => (
              <button
                key={doc.id}
                className="health-record-item"
                onClick={(e) => setSelected({ doc, opener: e.currentTarget })}
              >
                <span className="health-record-date">{formatDocumentDate(doc.documentDate)}</span>
                <span className="health-record-info">
                  <span className={`health-record-type-badge health-record-type--${doc.documentType}`}>
                    {DOCUMENT_TYPE_LABELS[doc.documentType] || doc.documentType}
                  </span>
                  <span className="health-record-title">{doc.title}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {selected && (
        <DocumentLightbox
          doc={selected.doc}
          opener={selected.opener}
          onClose={() => setSelected(null)}
          onDeleted={onDeleted}
        />
      )}
    </>
  );
}

function DeleteData({ onDelete, isDeleting }: Pick<MyHealthProps, 'onDelete' | 'isDeleting'>) {
  return (
    <div className="delete-data-section">
      <button className="delete-data-link" onClick={onDelete} disabled={isDeleting}>
        {isDeleting ? 'Deleting...' : 'Delete all my data'}
      </button>
    </div>
  );
}

/** US-16 AC7: another device erased the record and it could not be read. No value shows; storage and Delete stay. */
export function RecordHidden({ rootRef, storage, onDelete, isDeleting }: Pick<MyHealthProps, 'onDelete' | 'isDeleting'> & { rootRef: RefObject<HTMLDivElement>; storage: ReactNode }) {
  return (
    <div className="health-tool" data-clarity-mask="true" ref={rootRef}>
      <p role="alert">Your record did not load</p>
      {storage}
      <DeleteData onDelete={onDelete} isDeleting={isDeleting}/>
    </div>
  );
}
