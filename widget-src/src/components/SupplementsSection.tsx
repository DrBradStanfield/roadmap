// US-06 and US-62 AC30c, AC30e: Supplements' own list, each with its dose and
// unit, and the add row, whose search adds a preset or a custom
// name. Split from InputPanel.tsx (2026-11-09) when the touch fix grew it.
// US-80: with the screen's menu, the suggested list comes first, ticked from the rows as saved here, then the
// person's other supplements, the add row and the lines under the list.

import type { SupplementsView } from '@roadmap/health-core/record-forms';
import { formatShortDate } from '../lib/constants';
import { Fragment, useEffect, useId, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SUPPLEMENT_OPTIONS } from '@roadmap/health-core/types';
import { SUPPLEMENT_DOSE_REFUSED } from '@roadmap/health-core/supplement-dose';
import { supplementLayout, SUPPLEMENT_TEXT, SUPPLEMENT_DOSE_UNITS, customSupplementAdd, supplementNameKey, takenSupplementNames } from '@roadmap/health-core/input-form';
import { supplementDoseSave, supplementSearchOptions, typedSupplementName, type DoseSave } from '@roadmap/health-core/supplement-sheet';
import { asciiDigits, parseLocalisedNumber } from '@roadmap/health-core/parseNumber';
import { blockBadNumericKeys } from '../lib/blood-test-cell';
import { DRAFTS_CLEARED_EVENT } from '../lib/storage';
import { CLOSED, transition, type SupplementAddEvent } from '../lib/supplement-add';
import type { ApiSupplement } from '../lib/api-types';
import { shownSupplements, type SupplementMenu } from '@roadmap/health-core/supplement-list';
import { trackProductEvent } from '../lib/server-api';
import { eventProduct } from '@roadmap/health-core/us-products';
import { SuggestedSupplements, SupplementTick, type SuggestedRowActions } from './SuggestedSupplements';

export function SupplementsSection({ view, menu, supplements, onSupplementChange, onSupplementDelete }: {
  view?: SupplementsView;
  /** US-80: the suggested list's rows (the record screen's `supplementMenu`); none draws today's section. */
  menu?: SupplementMenu;
  supplements: ApiSupplement[];
  onSupplementChange: (key: string, name: string, doseValue: number | null, doseUnit: string | null) => void;
  onSupplementDelete: (key: string) => void;
}) {

type DoseDraft = { text: string; save: DoseSave; start: number | null; stored: number | null };
const [supplementDoseDrafts, setSupplementDoseDrafts] = useState<Record<string, DoseDraft | undefined>>({});

// Refused text stays visible across syncs, but a later correction must roll back to the newest outside dose.
// Remember the prop separately because our own partial saves must leave the edit's start intact.
useEffect(() => {
  setSupplementDoseDrafts(prev => {
    let next = prev;
    for (const { supplementKey: key, doseValue } of supplements) {
      const draft = prev[key];
      const stored = doseValue ?? null;
      if (!draft || draft.stored === stored) continue;
      if (next === prev) next = { ...prev };
      if (draft.save.kind === 'refused') {
        next[key] = { ...draft, stored, start: stored };
      } else {
        next[key] = draft.save.dose === stored ? { ...draft, stored } : undefined;
      }
    }
    return next;
  });
}, [supplements]);

/** A row's typed text: shown while refused, or while it reads as the saved dose, so "2," stays as typed under a saved 2
 *  (US-06 AC32); a dose saved from elsewhere replaces it. */
const typedDose = (s: ApiSupplement) => {
  const draft = supplementDoseDrafts[s.supplementKey];
  return draft && (draft.save.kind === 'refused' || draft.save.dose === s.doseValue) ? draft.text : undefined;
};
const refusedDose = (s: ApiSupplement) => supplementDoseDrafts[s.supplementKey]?.save.kind === 'refused';
// A row's element ids come from its place, never its key (US-09 AC7k).
const idPrefix = useId();
const doseErrorId = (row: number) => `${idPrefix}dose-error-${row}`;
// US-06 AC1c: each row control is named by its row's name span and a fixed word, never an attribute holding the name.
const nameId = (row: number) => `${idPrefix}name-${row}`;
const wordId = (word: 'dose' | 'unit' | 'remove') => `${idPrefix}word-${word}`;
// The add row opens the search in its place (Brad 2026-11-09, as Add a blood test).
// Its mode is one named state (lib/supplement-add.ts); events queue in order, so a blur sees the press before it.
const [add, send] = useReducer(transition, CLOSED);
const addingSupplement = add.phase === 'open';
const showSupplementDropdown = add.phase === 'open' && add.list;
const supplementSearch = add.phase === 'open' ? add.query : '';
const supplementDropdownRef = useRef<HTMLDivElement>(null);
const supplementSearchRef = useRef<HTMLInputElement>(null);
const supplementAddRef = useRef<HTMLButtonElement>(null);
/** This touch's claim: a finger is down on the list and has not scrolled it (a scroll is a pointercancel). */
const supplementTouch = useRef(false);
/** Back to the add row, the focus on it. */
const closeSupplementAdd = (event: Extract<SupplementAddEvent, { type: 'escaped' | 'added' }>) => {
  flushSync(() => send(event));
  supplementAddRef.current?.focus();
};

// An erase clears off-file drafts too, including one under a later reused key.
useEffect(() => {
  const drop = () => setSupplementDoseDrafts({});
  window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
  return () => window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
}, []);

useEffect(() => {
  if (!showSupplementDropdown) return;
  // On pointerdown, whose target is the element under the finger: a touch's
  // mousedown comes later, where WebKit's tap adjustment puts it (US-62 AC30e).
  const handleClickOutside = (e: PointerEvent) => {
    if (supplementDropdownRef.current && !supplementDropdownRef.current.contains(e.target as Node)) send({ type: 'pressedOutside' });
  };
  document.addEventListener('pointerdown', handleClickOutside);
  return () => document.removeEventListener('pointerdown', handleClickOutside);
}, [showSupplementDropdown]);

  const activeSupplements = supplements.filter(s => s.status === 'active');
  const layout = view?.layout ?? supplementLayout(activeSupplements.length);
  // Pending edits win until the next saved screen. A restart hides its stopped row immediately.
  const started = new Map(view?.active.map(s => [s.key, s.startedDay]));
  const stopped = view?.stopped.filter(s => !activeSupplements.some(a => a.supplementKey === s.key));
  const available = view?.choices.map(({ key, name, dose, unit }) => ({
    key, name, defaultDose: dose ?? undefined, defaultUnit: unit ?? undefined,
  })) ?? SUPPLEMENT_OPTIONS;
  const allOptions = available.filter(
    opt => !activeSupplements.some(s => s.supplementKey === opt.key),
  );
  // The search's rows, health-core's on both clients (US-06 AC36): the matches in list order, then the typed name last
  // when it is new. The name is the search trimmed and cut to 100 code points (AC31); a name already taken gets no row (AC1a).
  const { options } = supplementSearchOptions(supplementSearch, allOptions, takenSupplementNames(supplements));
  // At most eight matches show; the typed name's row is never cut.
  const shownOptions = options.filter((o, i) => o.kind === 'custom' || i < 8);
  const addSupplement = (key: string, name: string, defaultDose?: number, defaultUnit?: string) => {
    setSupplementDoseDrafts(prev => ({ ...prev, [key]: undefined }));
    onSupplementChange(key, name, defaultDose ?? null, defaultUnit ?? null);
    closeSupplementAdd({ type: 'added' }); // the focus back on the row, not lost to the page (AC30c)
  };
  const addCustomSupplement = (name: string) => {
    const { supplementKey, supplementName } = customSupplementAdd(name, supplements);
    addSupplement(supplementKey, supplementName);
  };
  const choose = (option: typeof options[number]) => option.kind === 'choice'
    ? addSupplement(option.choice.key, option.choice.name, option.choice.defaultDose, option.choice.defaultUnit)
    : addCustomSupplement(option.name);

  /** One taken supplement's dose, unit and remove controls (US-06). `stop`: how it is stopped: its remove button
   *  (today's section), a ticked box beside its name (the person's other supplements in the suggested list, US-80
   *  AC13), or the list row's own tick, whose dose controls leave out the name (AC5). `row` is its place among the
   *  active rows (US-09 AC7k). */
  const takenRow = (s: ApiSupplement, row: number, stop: 'remove' | 'tick' | 'row') => (
    <Fragment key={s.supplementKey}>
      <div className="supplement-row">
        {stop === 'tick' && <SupplementTick checked labelledBy={nameId(row)} onChange={(_, box) => stopOwn(s.supplementKey, box)}/>}
        <span className="supplement-name" id={nameId(row)} hidden={stop === 'row'}>{s.supplementName}</span>
        <div className="supplement-controls">
          <input
            // A text box, as NumericInputCell's: a number box can join "2,5" into 25 before the shared reader sees it (US-06 AC32).
            type="text"
            inputMode="decimal"
            className="supplement-dose"
            aria-labelledby={`${nameId(row)} ${wordId('dose')}`}
            placeholder="Dose"
            onKeyDown={blockBadNumericKeys}
            value={typedDose(s) ?? s.doseValue ?? ''}
            aria-invalid={refusedDose(s) || undefined}
            aria-describedby={refusedDose(s) ? doseErrorId(row) : undefined}
            onChange={e => {
              const raw = e.target.value;
              const draft = supplementDoseDrafts[s.supplementKey];
              const stored = s.doseValue ?? null;
              // An edit lasts until the box loses focus (onBlur) or a dose arrives from elsewhere; it keeps its start.
              const start = draft ? draft.start : stored;
              // Each change saves, so a box left as it loaded sends nothing: no stored dose to compare.
              const save = supplementDoseSave(raw, null);
              setSupplementDoseDrafts(prev => ({ ...prev, [s.supplementKey]: { text: raw, save, start, stored } }));
              if (save.kind === 'refused') {
                // Text that reads as no number at all ("5,000", "2,5,1"): a partial dose this edit sent on the way
                // ("5") meant something else, so the dose from before the edit goes back, unless a dose from elsewhere
                // has replaced it since (US-06 AC32). So does text ending in a decimal mark and exactly three digits
                // ("1.000", "0,250"), which may group thousands (AC32a). A number past the rule ("100000") keeps the last one (AC1b).
                const mayGroupThousands = /[.,]\d{3}$/.test(asciiDigits(raw).trim());
                if ((parseLocalisedNumber(raw) === undefined || mayGroupThousands) && draft?.save.kind === 'send' && draft.save.dose === stored && stored !== start) {
                  onSupplementChange(s.supplementKey, s.supplementName, start, s.doseUnit);
                }
                return;
              }
              onSupplementChange(s.supplementKey, s.supplementName, save.dose, s.doseUnit);
            }}
            onBlur={() => setSupplementDoseDrafts(prev => {
              const draft = prev[s.supplementKey];
              return draft ? { ...prev, [s.supplementKey]: { ...draft, start: s.doseValue ?? null } } : prev;
            })}
          />
          <select
            className="supplement-unit"
            aria-labelledby={`${nameId(row)} ${wordId('unit')}`}
            value={s.doseUnit ?? ''}
            onChange={e => onSupplementChange(s.supplementKey, s.supplementName, s.doseValue, e.target.value || null)}
          >
            <option value="">Unit</option>
            {(view?.units ?? SUPPLEMENT_DOSE_UNITS).map(unit => <option key={unit} value={unit}>{unit}</option>)}
          </select>
          {stop === 'remove' && <button
            type="button"
            className="supplement-remove"
            aria-labelledby={`${wordId('remove')} ${nameId(row)}`}
            onClick={() => onSupplementDelete(s.supplementKey)}
            title="Remove"
          >
            ×
          </button>}
        </div>
      </div>
      {started.has(s.supplementKey) && <span className="md-row-meta">Since {formatShortDate(started.get(s.supplementKey)!)}</span>}
      {refusedDose(s) && (
        <span className="error-message" id={doseErrorId(row)} role="alert">{SUPPLEMENT_DOSE_REFUSED}</span>
      )}
    </Fragment>
  );
  const list = menu && shownSupplements(menu, supplements);
  /** Unticks one of the person's own supplements, whose row then goes: the focus moves to the next tick in the
   *  section, or to "Add a supplement" (US-80 AC13). */
  const stopOwn = (key: string, box: HTMLInputElement) => {
    const ticks = [...(box.closest('.health-section')?.querySelectorAll<HTMLInputElement>('input.supplement-tick') ?? [])];
    const next = ticks[ticks.indexOf(box) + 1];
    flushSync(() => onSupplementDelete(key));
    (next?.isConnected ? next : supplementAddRef.current)?.focus();
  };
  const listed = (key: string) => !list || list.others.includes(key);

  // A tick saves the row's key and name, a product with no dose and a generic row with its preset's dose, through
  // the save path the add row uses; an untick stops it (US-80 AC5). The usage signal is the name alone (AC17).
  const actions: SuggestedRowActions = {
    tick: row => {
      // A row stopped before comes back as it was, as "Taking again" does; a new one takes its preset's dose.
      const before = view?.stopped.find(s => s.key === row.key);
      const preset = row.dose ? SUPPLEMENT_OPTIONS.find(o => o.key === row.key) : undefined;
      setSupplementDoseDrafts(prev => ({ ...prev, [row.key]: undefined }));
      if (before) onSupplementChange(row.key, before.name, before.dose, before.unit);
      else onSupplementChange(row.key, row.name, preset?.defaultDose ?? null, preset?.defaultUnit ?? null);
      // The drink sends no event: whether its row shows depends on the record (AC26).
      if (!row.product || eventProduct(row.product.product)) trackProductEvent('supplement_ticked');
    },
    // The record row that ticks it: its own key, or an older typed entry with its name (AC25).
    untick: row => onSupplementDelete(row.savedKey ?? row.key),
    rename: (row, name) => {
      const key = row.savedKey ?? row.key;
      const s = activeSupplements.find(a => a.supplementKey === key);
      onSupplementChange(key, name, s?.doseValue ?? null, s?.doseUnit ?? null);
    },
    dose: row => {
      const at = activeSupplements.findIndex(a => a.supplementKey === (row.savedKey ?? row.key));
      return at < 0 ? null : takenRow(activeSupplements[at], at, 'row');
    },
  };

  // The stopped rows: before the add row, or with the suggested list after it, so the add row sits under the list (US-80 AC13).
  const stoppedRows = !!stopped?.length && <>
          <h4 className="mh-group-label">Stopped</h4>
          {stopped.map(s => <div key={s.key} className="mh-record-row">
            <span>{s.name}
              {s.dose != null && <span className="md-row-meta">{s.dose} {s.unit}</span>}
              {s.stoppedDay && <span className="md-row-meta">Stopped {formatShortDate(s.stoppedDay)}</span>}
            </span>
            <button type="button" className="md-back" onClick={() => addSupplement(s.key, s.name, s.dose ?? undefined, s.unit ?? undefined)}>Taking again</button>
          </div>)}
  </>;

  return (
    <div className="section-card">
      <section className="health-section" aria-label={SUPPLEMENT_TEXT.title}>
        {/* Active supplements list; the fixed words that name each row's controls (US-06 AC1c) */}
        <span hidden id={wordId('dose')}>dose</span>
        <span hidden id={wordId('unit')}>dose unit</span>
        <span hidden id={wordId('remove')}>Remove</span>
        {list && <SuggestedSupplements list={list} actions={actions}/>}
        {activeSupplements.map((s, row) => listed(s.supplementKey) && takenRow(s, row, list ? 'tick' : 'remove'))}

        {!list && stoppedRows}

        {/* Add other supplement: a row like Add a blood test, its search behind it. */}
        <div className="supplement-add mh-add-test" ref={supplementDropdownRef} onBlur={e => {
          // Focus leaving the search and its list empty, by Tab or a tap elsewhere: back to the row (#985).
          // Escape in either goes back too, the focus on the row (keydown below).
          // A press in the list blurs it first on an iPhone; closing then moved the next card under the finger (AC30g).
          // Only an empty search with no press held closes (transition).
          if (addingSupplement && !e.currentTarget.contains(e.relatedTarget as Node | null)) flushSync(() => send({ type: 'focusLeft' }));
        }} onKeyDown={e => { if (e.key === 'Escape' && addingSupplement) closeSupplementAdd({ type: 'escaped' }); }}>
          {!addingSupplement ? (
            <button ref={supplementAddRef} type="button" className="alr-add-btn" onClick={() => {
              // Shown and focused inside the tap itself, so a phone opens its keyboard (US-01 AC6).
              flushSync(() => send({ type: 'opened' }));
              supplementSearchRef.current?.focus();
            }}>
              + {layout.add}
            </button>
          ) : (<>
          <input
            ref={supplementSearchRef}
            type="text"
            placeholder={layout.add + '...'}
            value={supplementSearch}
            onFocus={() => send({ type: 'focused' })}
            onChange={e => send({ type: 'typed', query: e.target.value })}
            onKeyDown={e => {
              // Return adds the exact match, else the list's first option, else the typed name (AC30e).
              const typed = typedSupplementName(supplementSearch);
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !typed) return;
              e.preventDefault();
              const pick = options.find(o => o.kind === 'choice' && supplementNameKey(o.choice.name) === supplementNameKey(typed)) ?? options[0];
              if (pick) choose(pick);
            }}
          />
          {showSupplementDropdown && shownOptions.length > 0 && (
            // A press in the list keeps the focus in the search, so its blur never closes it first.
            // A tap chooses from its touchend, whose target is the option under the finger. Its
            // default prevented, no mousedown or click follows to land where WebKit's tap
            // adjustment or the closing keyboard puts it (iPhone: nothing was added, AC30e).
            <div className="supplement-dropdown" onMouseDown={e => e.preventDefault()}
              onPointerDown={e => { supplementTouch.current = e.pointerType === 'touch'; send({ type: 'pressedList' }); }}
              onPointerCancel={() => { supplementTouch.current = false; send({ type: 'pressCancelled' }); }}
              onTouchEnd={e => {
                const option = (e.target as Element).closest('button');
                if (!supplementTouch.current || !option) return;
                supplementTouch.current = false;
                e.preventDefault();
                option.click();
              }}>
              {shownOptions.map(option => (
                <button
                  key={option.kind === 'choice' ? option.choice.key : 'custom'}
                  type="button"
                  className={option.kind === 'choice' ? 'supplement-dropdown-item' : 'supplement-dropdown-item supplement-custom'}
                  onClick={() => choose(option)}
                >
                  {option.kind === 'choice' ? option.choice.name : `+ Add "${option.name}"`}
                </button>
              ))}
            </div>
          )}
          </>)}
        </div>
        {list && stoppedRows}
        {list?.lines.map(line => <p key={line} className="us-ownership no-print">{line}</p>)}
      </section>
    </div>
  );
}
