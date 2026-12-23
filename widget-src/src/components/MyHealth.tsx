import { InboxSlot } from '../lib/inbox-slot';
import { UPLOAD_LABS_LABEL } from '@roadmap/health-core/upload-text';
import { Fragment, memo, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { byNewestDocument, DOCUMENT_TYPE_LABELS } from '@roadmap/health-core/document-path';
import { isLabArchiveDocument, type DocumentView } from '@roadmap/health-core/document-save';
import { TOPICS, type TopicId } from '@roadmap/health-core/plan-sections';
import { medicationList } from '@roadmap/health-core/health-records-medications';
import { readableRecordSync } from '../lib/roadmap-data';
import type { recordScreen } from '../lib/roadmap-data';
import { supplementLayout, type FormSection } from '@roadmap/health-core/input-form';
import type { SupplementMenu } from '@roadmap/health-core/supplement-list';
import type { RecordMedicationSave } from '@roadmap/health-core/record-medication-form';
import { Medicines, Questions, RecordSheet, Screenings, type Sheet, type Send } from './RecordSheets';
import { UPLOAD_LABS_PLACEMENTS } from '@roadmap/health-core/product-events';
import type { UploadOpen } from './UploadModal';
import { UPLOAD_INTENT } from '../lib/upload-loader';
import type { StatTile } from '@roadmap/health-core/stat-tiles';
import { DocumentLightbox } from './DocumentLightbox';
import { formatDocumentDate } from '../lib/document-format';
import { revealAndFocus, topMargin } from '../lib/reveal';
import { trackProductEvent } from '../lib/server-api';
import { observeVisibility } from '../lib/observe-visibility';
import { MetricRows, TopicHeading, recordRows, type RowModel } from './MyDataRows';
import { AppleCards, AppleHistory, useAppleHealth } from './AppleHealth';
import type { PageSubject } from '../lib/value-view-machine';
import type { AppleHealthCard } from '@roadmap/health-core/apple-health-view';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';
import { PlanCardList, QuickStats } from './PlanCards';
import { PlanEmptyPreview } from './PlanEmptyPreview';
import type { PlanView } from './ResultsPanel';
import { SettingsSheet } from './SettingsSheet';
import { GuestContext } from '../lib/storage-notice';
import { getChatHistory, hasChatHistoryLayer } from '../lib/chat-history-access';
import { CHAT_HELD_START, offersDelete, transition as chatHeldTransition } from '../lib/chat-held-machine';
import { SectionNav } from './SectionNav';
import type { DerivedSeries } from '../storage/roadmap-store';

/** What the form (InputPanel) hands My health: its parts, its rows' data and its value page. */
export interface FormSlots {
  panelRef: RefObject<HTMLDivElement>;
  messages: ReactNode;
  aboutCard: ReactNode;
  aboutYouLow: boolean;
  unitPill: ReactNode;
  fullForm: boolean;
  planReady: boolean;
  sheet: Sheet;
  send: Send;
  pageOpen: boolean;
  reading: { reader: ReactNode; back: () => void } | null;
  renderPage: (tiles: StatTile[], tilePages: Record<string, string[]>, egfrPage?: { page: string; row: RowModel }) => ReactNode;
  applePage?: { key: AppleHealthCard['key']; close: () => void; drop: () => void } | null;
  rows: { open: (s: PageSubject, from?: Element) => void; withoutWeight: boolean };
  vitalsCue: ReactNode;
  bloodCue: ReactNode;
  tableShown: boolean;
  showTable: (open: boolean) => void;
  table: ReactNode;
  addTest: ReactNode;
  saveMedicine: (answer: RecordMedicationSave) => void;
  screening: (section: FormSection) => ReactNode;
  supplements: (view?: NonNullable<MyHealthProps['screen']>['myData']['supplements'], menu?: SupplementMenu) => ReactNode;
}

export interface MyHealthProps {
  form: FormSlots;
  plan: PlanView;
  /** The plan's tiles: under the onboarding, and on their rows' pages (US-62 AC25, AC26). */
  tiles: StatTile[];
  /** The worked-out rows' series: waist-to-height and eGFR (US-62 AC21). */
  series: DerivedSeries;
  screen?: ReturnType<typeof recordScreen>;
  /** US-09 AC30: the storage button, on the title line (US-62 AC24). */
  storageBar?: ReactNode;
  personButton?: ReactNode;
  /** Drawn here on a phone only, where the storage button is in Account: US-01 AC5's alert, and
   *  US-09 AC30's reconnect or waiting save (`syncAlert`). On desktop the storage button says them. */
  saveAlert?: ReactNode;
  syncAlert?: ReactNode;
  inboxUnits?: import('@roadmap/health-core/units').UnitSystem;
  settingsOpen: boolean;
  chatOpen: boolean;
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

/** The phone's jump pills, the iPhone's set (US-79 AC29): ids only. */
const PILLS: readonly TopicId[] = ['bloodTests', 'screening', 'supplements'];
// The shortcut's word is the shared table's (US-73 AC23), as on the iPhone.
const shortcutOf = (id: TopicId) => TOPICS.find(t => t.topic === id)!.shortcut;

/** App Review 1.4.1 (US-73 AC13), the iPhone's `EducationNote.myHealth`. Words: Brad, 2026-11-15.
 *  Desktop: on the title's row, after it; a phone: under the (hidden) title. */
const EDUCATION_LINE = 'For education, not medical advice. Always talk to your doctor.';

const RowsCard = memo(function RowsCard({ rows, onOpen, extra }: { rows: RowModel[]; onOpen: (s: ValueSubject, from?: Element) => void; extra?: ReactNode }) {
  return (
    <div className="section-card mh-rows-card">
      <MetricRows rows={rows} onOpen={onOpen}/>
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

export function MyHealth({ form, inboxUnits, plan, tiles, series, screen, storageBar, personButton, saveAlert, syncAlert, settingsOpen, chatOpen, onSettingsClose, settingsHost, reminders, storageCard, onDelete, recordHeld, isDeleting, storageAtFoot,
  sectionsRef, healthDocuments, onDocumentDeleted, setShowUploadModal, onPlanReadyDismiss, titleRef, readyTitleRef }: MyHealthProps) {
  // The form's row opener changes every render; the rows take a stable one, so memo'd rows stay put.
  const openRef = useRef(form.rows.open);
  openRef.current = form.rows.open;
  const onOpen = useCallback((s: ValueSubject, from?: Element) => openRef.current(s, from), []);

  const { sheet, send } = form;
  const { withoutWeight } = form.rows;
  const egfrPage = screen?.myData.planRows.egfrOnPage;
  const rowsOf = useMemo(() => recordRows(screen, series, withoutWeight), [screen, series, withoutWeight]);
  const egfr = rowsOf.bloodTests?.find(row => row.key === 'egfr');
  const data = screen?.myData;
  const hasContent = (id: TopicId) => rowsOf[id]?.length || plan.layout?.sections.some(s => s.topic === id);
  const appleTopics = ['sleep', 'fitness'] as const;
  const targets = appleTopics.filter(id => form.fullForm && hasContent(id))
    .map(id => `[data-topic="${id}"]`).join(',') || (form.fullForm ? '.mh-sections > .mh-topics' : '.mh-topics');
  const apple = useAppleHealth(form.panelRef, data && !isDeleting ? targets : null, data?.vo2Bands);
  const appleCard = apple.find(c => c.key === form.applePage?.key);
  useEffect(() => {
    if (!isDeleting && !appleCard) form.applePage?.drop();
  }, [isDeleting, appleCard, form.applePage]);
  const layout = data?.supplements.layout ?? supplementLayout(0);
  const questions = screen?.plan.questions;
  const topics = TOPICS.filter(({ topic }) => apple.some(c => c.topic === topic) || hasContent(topic) || topic === 'supplements'
    || (topic === 'screening' && (data?.screeningNote || data?.screenings.length)));
  const jump = (id: string) => revealAndFocus(document.getElementById(`mh-topic-${id}`), 'start');
  const topicSection = ({ topic: id, title }: typeof TOPICS[number]) => {
    const rows = rowsOf[id] ?? [];
    const section = plan.layout?.sections.find(s => s.topic === id);
    const cards = section?.cards ?? [];
    const placementOf = id === 'weight' || id === 'cholesterol' || id === 'bloodPressure' ? questions?.topics[id] : undefined;
    const appleCards = apple.filter(c => c.topic === id);
    if (!form.fullForm) {
      const ids = placementOf ? [...placementOf.underRows, ...placementOf.amongCards, ...placementOf.last] : [];
      if (!ids.length && !appleCards.length) return null;
      return (
        <section key={id} className="mh-topic" data-topic={id} aria-labelledby={`mh-topic-${id}`}>
          <TopicHeading title={title} icon={id} id={`mh-topic-${id}`}/>
          <AppleCards cards={appleCards} open={form.rows.open}/>
          <Questions ids={ids} cards={questions?.cards} send={send}/>
        </section>
      );
    }
    const split = placementOf?.cardsAbove ?? cards.length;
    const draw = (start: number, end: number) => {
      const part = cards.slice(start, end);
      return <PlanCardList cards={part} ids={part.map((_, i) => `mh-card-${TOPICS.findIndex(t => t.topic === id)}-${start + i}`)} plan={plan}/>;
    };
    // "Upload labs" on the right of three headings (US-73 AC14, Brad's words 2026-11-23), naming its heading.
    const placement = UPLOAD_LABS_PLACEMENTS.find(word => word === id);
    const upload = placement && setShowUploadModal && (
      <button type="button" className="mh-head-text-btn" {...UPLOAD_INTENT} onClick={e => { trackProductEvent('upload_labs_opened', { placement }); setShowUploadModal({ opener: e.currentTarget }); }}>{UPLOAD_LABS_LABEL}</button>
    );
    const planCards = <>
      <Questions ids={placementOf?.underRows} cards={questions?.cards} send={send}/>
      {draw(0, split)}
      <Questions ids={placementOf?.amongCards} cards={questions?.cards} send={send}/>
      {draw(split, cards.length)}
    </>;
    return (
      <section key={id} className="mh-topic" data-topic={id} aria-labelledby={`mh-topic-${id}`}>
        <TopicHeading title={title} icon={id} id={`mh-topic-${id}`} action={upload}/>
        <AppleCards cards={appleCards} open={form.rows.open}/>
        {id === 'bloodTests' ? (
          <div className="section-card section-card--bt mh-rows-card">
            {!form.tableShown && (
              <div className="md-section">
                <MetricRows rows={rows} onOpen={onOpen}/>
                {form.bloodCue}
                {form.addTest && <div className="mh-add-test">{form.addTest}</div>}
                <div className="md-foot">
                  <button type="button" className="md-foot-btn" onClick={() => form.showTable(true)}>All results as a table</button>
                </div>
              </div>
            )}
            {form.table}
          </div>
        ) : id === 'screening' && screen ? <Screenings screen={screen} plan={plan} send={send}/>
          : id === 'bloodPressure' ? <>
            <RowsCard rows={rows.slice(0, 1)} onOpen={onOpen}/>
            <RowsCard rows={rows.slice(1)} onOpen={onOpen}/>
          </> : rows.length > 0 && <RowsCard rows={rows} onOpen={onOpen} extra={id === 'weight' ? form.vitalsCue : undefined}/>}
        {/* US-80: the suggested list holds the supplement cards, then the person's own and the add row; with no
            plan there is no list, and the topic draws as before (US-73 AC19). */}
        {id === 'supplements' ? screen?.supplementMenu ? form.supplements(data?.supplements, screen.supplementMenu) : layout.order.map(key => (
          <Fragment key={key}>
            <h4 className="mh-taken-title">{layout[key]}</h4>
            {key === 'taking' ? form.supplements(data?.supplements) : planCards}
          </Fragment>
        )) : planCards}
        {data && (id === 'weight' || id === 'cholesterol') && <Medicines rows={data.medicines.filter(r => r.topic === id)} send={send}/>}
        {id === 'cholesterol' && <ProviderMedicineCard/>}
        <Questions ids={placementOf?.last} cards={questions?.cards} send={send}/>
      </section>
    );
  };
  // Scan results and letters; blood-test reports are left out, their values are the rows (US-62 AC33).
  const documents = (healthDocuments ?? []).filter(d => !isLabArchiveDocument(d));
  const navTopics = [...topics.map(t => ({ id: t.topic as string, title: t.title })),
    ...(documents.length > 0 ? [{ id: 'documents', title: 'Documents' }] : [])];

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
    <InboxSlot key="inbox" place="settings" units={inboxUnits}/>,
    <Fragment key="reminders">{reminders}</Fragment>,
    !storageFirst && storage,
    (recordHeld || offersDelete(chatHeld)) && (
      <DeleteData key="delete" onDelete={onDelete} isDeleting={isDeleting}/>
    ),
  ];
  const title = <h2 ref={titleRef} className="mh-title" tabIndex={-1}>My health</h2>;
  // Desktop: the doctor line on the title's row (Brad 2026-11-23); a phone: under it, as before (US-73 AC13).
  const education = <p className="mh-education">{EDUCATION_LINE}</p>;
  // A modal makes the rest of the document inert. Keep its reader inside it.
  const pageReader = (sheet.kind === 'closed' || form.pageOpen) && form.reading?.reader;
  return (
    <div ref={form.panelRef} className={`health-input-panel mh-page${form.pageOpen || pageReader || settingsOpen ? ' md-page-open' : ''}`}>
      <div className="mh-header">
        {inTab ? title : <div className="mh-heading">{title}{education}</div>}
        {!inTab && (personButton || storageBar) && <div className="mh-header-actions">{storageBar}{personButton}</div>}
        {inTab && <>{saveAlert}{syncAlert}</>}
      </div>
      {inTab && education}
      {!settingsOpen && !chatOpen && !form.pageOpen && !pageReader && sheet.kind === 'closed' && <InboxSlot place="plan" units={inboxUnits}/>}
      {inTab
        ? settingsHost && createPortal(<SettingsSheet action={storageBar}>{settingsParts}</SettingsSheet>, settingsHost)
        : settingsOpen && <SettingsSheet onClose={onSettingsClose}>{settingsParts}</SettingsSheet>}
      {/* Settings cover an open value page; it stays mounted, so its typing waits (US-62 AC10). */}
      <div className="mh-page-host" hidden={settingsOpen}>
        {form.renderPage(tiles, screen?.myData.planRows.tilePages ?? {}, egfrPage && egfr ? { page: egfrPage, row: egfr } : undefined)}
        {form.applePage && appleCard && <AppleHistory card={appleCard} close={form.applePage.close}/>}
        {pageReader}
      </div>
      {form.messages}
      {/* Where Starting info was, once the onboarding ends here (US-62 AC31). */}
      {onPlanReadyDismiss && <PlanReadyCard onDismiss={onPlanReadyDismiss} settled={form.aboutYouLow} titleRef={readyTitleRef}/>}
      {/* The onboarding, as before, until About you goes low (US-62 AC25); then About you sits in Settings. */}
      {!form.aboutYouLow && form.aboutCard}
      {!form.fullForm && questions && <div className="mh-topics">{TOPICS.map(topicSection)}</div>}
      {!form.planReady ? <PlanEmptyPreview/> : !form.aboutYouLow && tiles.length > 0 && <QuickStats tiles={tiles}/>}
      {form.fullForm && (
        // Desktop: the section list beside the topics (US-62 AC27); a phone: the three pills under the title.
        <div className="mh-sections" ref={sectionsRef}>
          <SectionNav tableShown={form.tableShown} topics={navTopics} onJump={jump}/>
          <div className="mh-topics">
            {/* The PDF box above the pills (Brad 2026-11-09); on desktop, atop the topics. */}
            {plan.pdf}
            <div className="mh-pills no-print">
              {PILLS.map(id => <button key={id} type="button" className="mh-pill" onClick={() => jump(id)}>{shortcutOf(id)}</button>)}
            </div>
            {topics.map(topicSection)}
            {/* In the topics' column, so the desktop list beside it reaches it (US-62 AC33). */}
            {documents.length > 0 && <HealthRecordsSection documents={documents} onDeleted={onDocumentDeleted} />}
          </div>
        </div>
      )}
      {screen && <RecordSheet reading={form.pageOpen ? null : form.reading} state={sheet} screen={screen} plan={plan} send={send} fields={form.screening} save={form.saveMedicine}/>}
      {!form.fullForm && documents.length > 0 && <HealthRecordsSection documents={documents} onDeleted={onDocumentDeleted} />}
      {!settingsOpen && storageCard && <div className="mh-foot-storage" hidden={!storageAtFoot}>{storageCard}</div>}
      {!form.fullForm && plan.pdf}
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
        Each section below shows your numbers and suggestions to discuss with your doctor. Add blood pressure or blood tests to see more.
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
