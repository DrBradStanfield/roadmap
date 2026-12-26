import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ChoiceChange } from '@roadmap/health-core/upload-choices';
import type { ListRow, UploadList as List } from '@roadmap/health-core/upload-list';
import type { ListPage } from '@roadmap/health-core/upload-list-page';
import type { CellUnit } from '@roadmap/health-core/cell-unit';
import type { LpaUnit, MetricType } from '@roadmap/health-core/units';
import type { UploadView } from '@roadmap/health-core/upload-view';
import { ROW_NAME_PARTS } from '@roadmap/health-core/upload-text';
import { transition, type Draft, type DraftEvent } from '../lib/upload-list-draft';
import type { ListNameIds } from '../lib/upload-list-names';
import { UploadListRow, type RowEvents } from './UploadListRow';
import { DayHeader } from './UploadListDays';
import { FitRow, titleKey, UploadListDocuments } from './UploadListDocuments';
import { Done, Files, NotSaved } from './UploadListParts';
import './UploadList.css';

export interface UploadListProps {
  list: List;
  view: UploadView;
  page: ListPage;
  // Apply the choice before returning.
  choose: (fileId: string, change: ChoiceChange) => void;
  // Save commits the draft, then immediately reads the view after every `choose`.
  // React state may still be stale.
  reread: () => UploadView;
  save: () => void;
  stop: () => void;
  retry: () => void;
  cancel: () => void;
  done: () => void;
  // Set the given unit. A flip can disagree while the record's units are held.
  unitTo: (metric: MetricType, unit: CellUnit) => void;
  lpaUnitTo: (unit: LpaUnit) => void;
  openedAll?: () => void;
}

export function controlAt(root: ParentNode | null, at: string): HTMLElement | null {
  const el = [...(root?.querySelectorAll<HTMLElement>('[data-at]') ?? [])].find((e) => e.dataset.at === at);
  return el && !el.matches('input, button') ? el.querySelector<HTMLElement>('button') : el ?? null;
}

function bySection(rows: ListRow[]): Array<{ key: string; rows: ListRow[] }> {
  const groups = new Map<string, ListRow[]>();
  for (const r of rows) groups.set(r.section, [...(groups.get(r.section) ?? []), r]);
  return [...groups].map(([key, rs]) => ({ key, rows: rs }));
}

const newErrors = (before: List, after: List) => {
  const had = new Map(before.rows.map((r) => [r.key, r.error]));
  return after.rows.filter((r) => r.error && had.get(r.key) !== r.error).map((r) => r.error!);
};

export function UploadList({ list, view, page, choose, reread, save, stop, retry, cancel, done, unitTo, lpaUnitTo, openedAll }: UploadListProps) {
  // A blur and the next row's typing can land in one batch. Read the draft synchronously.
  const live = useRef<Draft>(null);
  const [draft, setDraft] = useState<Draft>(null);
  // Rows shown since the last Show all press stay shown so none hides under the person's hand.
  const [latch, setLatch] = useState<{ open: boolean | null; kept: ReadonlySet<string> }>({ open: null, kept: new Set() });
  const [focused, setFocused] = useState<string | null>(null);
  // A choice's new list must land in the same render as `acted`.
  // Clearing `acted` on an unchanged list keeps a later engine step from being announced.
  const [said, setSaid] = useState({ list, acted: false, n: 0, text: '' });
  if (said.list !== list || said.acted) {
    const fresh = said.acted && said.list !== list ? newErrors(said.list, list) : [];
    setSaid(fresh.length ? { list, acted: false, n: said.n + 1, text: fresh.join(' ') } : { ...said, list, acted: false });
  }
  const root = useRef<HTMLDivElement>(null);
  const rowsId = useId();
  const namesId = useId();
  const names = useMemo((): ListNameIds => {
    const file = new Map(view.files.rows.map((f, i) => [f.fileId, `${namesId}f${i}`]));
    const day = new Map(list.days.map((d, i) => [d.key, `${namesId}d${i}`]));
    return { valueFrom: `${namesId}v`, commas: [`${namesId}c0`, `${namesId}c1`], again: `${namesId}a`, file: (id) => file.get(id) ?? '', day: (key) => day.get(key) ?? '' };
  }, [namesId, view.files.rows, list.days]);
  const byKey = useMemo(() => new Map(list.rows.map((r) => [r.key, r])), [list]);
  const editable = view.editable ?? false;
  const open = latch.open ?? (list.rows.length > 0 ? false : null);
  const all = open ?? list.check === null;
  const shown = (row: ListRow) => all || row.attention || row.key === draft?.key || row.key === focused || latch.kept.has(row.key);
  const newlyShown = list.rows.filter((r) => shown(r) && !latch.kept.has(r.key)).map((r) => r.key);
  if (open !== latch.open || newlyShown.length) setLatch({ open, kept: newlyShown.length ? new Set([...latch.kept, ...newlyShown]) : latch.kept });

  // Route every user choice through here so its errors are announced.
  const pick = (fileId: string, change: ChoiceChange) => {
    setSaid((s) => (s.acted ? s : { ...s, acted: true }));
    choose(fileId, change);
  };
  const dispatch = (e: DraftEvent) => {
    const step = transition(live.current, e);
    live.current = step.draft;
    setDraft(step.draft);
    const sent = step.send;
    if (!sent) return;
    const row = byKey.get(sent.key);
    const letter = view.documents?.rows.find((d) => titleKey(d.fileId) === sent.key);
    if (row) pick(row.fileId, { typed: row.ref, text: sent.text, unit: sent.unit, ...(row.saved && { saved: row.saved }) });
    else if (letter) pick(letter.fileId, { document: { title: sent.text } });
  };
  // A draft whose input is gone is dropped unsent.
  const inputs = useMemo(() => new Set([...list.rows.filter((r) => r.input === 'number').map((r) => r.key), ...(view.documents?.rows ?? []).map((d) => titleKey(d.fileId))]), [list, view.documents]);
  useEffect(() => { if (live.current && !inputs.has(live.current.key)) dispatch({ type: 'rows', inputs }); }, [inputs]);

  const on: RowEvents = {
    type: (key, text, unit, unitLabel) => dispatch({ type: 'type', key, text, unit, unitLabel }),
    commit: () => dispatch({ type: 'commit' }),
    focus: (key) => dispatch({ type: 'focus', key }),
    escape: () => { const had = live.current !== null; dispatch({ type: 'escape' }); return had; },
    choose: pick,
    // Commit first. iOS Safari may not blur on a tap of a control that takes no focus.
    unitTo: (metric, unit) => { dispatch({ type: 'commit' }); unitTo(metric, unit); },
    lpaUnitTo: (unit) => { dispatch({ type: 'commit' }); lpaUnitTo(unit); },
  };

  const pressSave = () => {
    dispatch({ type: 'commit' });
    const now = reread();
    if (now.save.enabled) save();
    else if (now.save.blockers[0]) controlAt(root.current, now.save.blockers[0].at)?.focus();
  };

  const failed = view.sections.find((s) => s.kind === 'failed');
  if (view.done) return <Done done={view.done} label={view.doneLabel} files={view.files.rows.filter((f) => f.notFullyRead).map((f) => ({ name: f.name, line: f.status }))} onDone={done} />;

  const notSaved = view.sections.find((s) => s.kind === 'notSaved');
  const days = new Map(list.days.map((d) => [d.key, d]));
  return (
    <div
      className="upload-list" ref={root} data-draft={draft?.key}
      onFocus={(e) => setFocused(e.target.closest<HTMLElement>('li[data-key]')?.dataset.key ?? null)}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) setFocused(null); }}
    >
      {/* A polite announcement keeps a check after blur from cutting off the next field's name. */}
      <div className="hr-sr-only" aria-live="polite">{said.text && <p key={said.n}>{said.text}</p>}</div>
      <span id={names.valueFrom} hidden>{ROW_NAME_PARTS.valueFrom}</span>
      {names.commas.map((id) => <span key={id} id={id} hidden>,</span>)}
      <span id={names.again} hidden>{`, ${ROW_NAME_PARTS.again}`}</span>
      <p className="review-summary">{view.summary}</p>
      {view.alreadySaved && <p className="review-overview-line">{view.alreadySaved}</p>}
      {view.refused && <p className="upload-error">{view.refused}</p>}
      {view.progress && (
        <div className="upload-list-progress">
          <p className="review-overview-line">{view.progress.line}</p>
          {view.progress.zip && <p className="review-overview-footer">{view.progress.zip}</p>}
          {view.stop && <button type="button" className="review-cancel-btn" onClick={stop}>{view.stop.label}</button>}
        </div>
      )}
      {list.check && <h4 className="review-check-title">{list.check}</h4>}
      {list.checkNote && <p className="review-overview-footer">{list.checkNote}</p>}
      <div className="upload-list-groups" id={rowsId}>
        {bySection(list.rows).map((g) => {
          const control = days.get(g.key);
          return (
            <section key={g.key} className="upload-list-group" data-section={g.key}>
              {control && <DayHeader control={control} editable={editable} choose={pick} shownId={names.day(control.key)} commas={names.commas} />}
              <ul className="upload-list-rows">
                {g.rows.map((row) => (
                  <UploadListRow
                    key={row.key} row={row} on={on} editable={editable} hidden={!shown(row)} names={names}
                    value={draft?.key === row.key ? draft.text : row.typed?.text ?? row.shown.text}
                    draftLabel={draft?.key === row.key ? draft.unitLabel ?? row.unit.label : null}
                  />
                ))}
              </ul>
            </section>
          );
        })}
        {(list.showAll || all) && (
          <p className="upload-list-show-all">
            <button type="button" className="review-disclosure" aria-expanded={all} aria-controls={rowsId} onClick={() => { if (!all) openedAll?.(); setLatch({ open: !all, kept: new Set() }); }}>
              {all ? list.hide : list.showAll}
            </button>
          </p>
        )}
      </div>
      {page.fits?.map(row => <FitRow key={row.fileId} row={row} name={view.files.rows.find(f => f.fileId === row.fileId)?.name ?? ''}
        editable={editable} fix={document => pick(row.fileId, { document })} />)}
      {view.documents && (
        <UploadListDocuments
          documents={view.documents} names={new Map(view.files.rows.map((f) => [f.fileId, f.name]))} letters={page.letters} editable={editable} on={on}
          fix={(fileId, fix) => pick(fileId, { document: fix })}
          titleOf={(fileId, title) => (draft?.key === titleKey(fileId) ? draft.text : title)}
        />
      )}
      {notSaved?.kind === 'notSaved' && <NotSaved section={notSaved} />}
      <Files files={view.files} failed={failed?.kind === 'failed' ? failed : undefined} retry={retry} nameId={names.file} />
      <div className="review-actions upload-list-actions">
        <div className="upload-list-save-line" role="status">
          {view.save.why && <p className="upload-list-why">{view.save.why}</p>}
          {view.save.error && <p className="upload-error">{view.save.error}</p>}
        </div>
        <button type="button" className="btn-primary review-save-btn" aria-disabled={!view.save.enabled} disabled={!editable} onClick={pressSave}>
          {page.save}
        </button>
        <button type="button" className="review-cancel-btn" disabled={view.closeEnabled === false} onClick={cancel}>{page.close}</button>
      </div>
    </div>
  );
}
