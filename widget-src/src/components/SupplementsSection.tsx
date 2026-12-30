import type { SupplementsView } from '@roadmap/health-core/record-forms';
import { formatShortDate } from '../lib/constants';
import { Fragment, useEffect, useId, useReducer, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { SUPPLEMENT_OPTIONS } from '@roadmap/health-core/types';
import { isDoseUnit, SUPPLEMENT_DOSE_REFUSED } from '@roadmap/health-core/supplement-dose';
import { supplementLayout, SUPPLEMENT_TEXT, SUPPLEMENT_DOSE_UNITS, customSupplementAdd, supplementNameKey, takenSupplementNames } from '@roadmap/health-core/input-form';
import { withDoseUnit, supplementDoseSave, supplementSearchOptions, typedSupplementName } from '@roadmap/health-core/supplement-sheet';
import { readNumericCell } from '@roadmap/health-core/cell-input';
import { asciiDigits } from '@roadmap/health-core/parseNumber';
import { numberText } from '@roadmap/health-core/typed-number';
import { DRAFTS_CLEARED_EVENT } from '../lib/storage';
import { CLOSED, transition, type SupplementAddEvent } from '../lib/supplement-add';
import type { ApiSupplement } from '../lib/api-types';
import { shownSupplements, type SupplementMenu } from '@roadmap/health-core/supplement-list';
import { trackProductEvent } from '../lib/server-api';
import { eventProduct } from '@roadmap/health-core/us-products';
import { SuggestedSupplements, SupplementTick, type SuggestedRowActions } from './SuggestedSupplements';
import { OFF_LIST } from './form-kit';

export function SupplementsSection({ view, menu, supplements, onSupplementChange, onSupplementDelete }: {
  view?: SupplementsView;
  menu?: SupplementMenu;
  supplements: ApiSupplement[];
  onSupplementChange: (key: string, name: string, doseValue: number | null, doseUnit: string | null) => void;
  onSupplementDelete: (key: string) => void;
}) {

// `named` is the unit typed with the number while none is picked. `asked` shows the question for a unit.
type DoseDraft = { text: string; save: ReturnType<typeof withDoseUnit>; start: number | null; stored: number | null; named?: string; asked?: boolean };
const [supplementDoseDrafts, setSupplementDoseDrafts] = useState<Record<string, DoseDraft | undefined>>({});

// Keep refused text across syncs. Roll back to the newest outside dose.
// Our own partial saves must leave the edit’s start intact.
useEffect(() => {
  setSupplementDoseDrafts(prev => {
    let next = prev;
    for (const { supplementKey: key, doseValue } of supplements) {
      const draft = prev[key];
      const stored = doseValue ?? null;
      if (!draft || draft.stored === stored) continue;
      if (next === prev) next = { ...prev };
      if (draft.save.kind !== 'send') {
        next[key] = { ...draft, stored, start: stored };
      } else {
        next[key] = draft.save.dose === stored ? { ...draft, stored } : undefined;
      }
    }
    return next;
  });
}, [supplements]);

// Use row index for element ids, never the supplement key.
const idPrefix = useId();
const doseErrorId = (row: number) => `${idPrefix}dose-error-${row}`;
// Name controls via aria-labelledby on the name span and fixed words, never an attribute holding the name.
const nameId = (row: number) => `${idPrefix}name-${row}`;
const wordId = (word: 'dose' | 'unit' | 'remove') => `${idPrefix}word-${word}`;
const [add, send] = useReducer(transition, CLOSED);
const addingSupplement = add.phase === 'open';
const showSupplementDropdown = add.phase === 'open' && add.list;
const supplementSearch = add.phase === 'open' ? add.query : '';
const supplementDropdownRef = useRef<HTMLDivElement>(null);
const supplementSearchRef = useRef<HTMLInputElement>(null);
const supplementAddRef = useRef<HTMLButtonElement>(null);
// A touch can choose an option until scrolling cancels the press.
const supplementTouch = useRef(false);
const closeSupplementAdd = (event: Extract<SupplementAddEvent, { type: 'escaped' | 'added' }>) => {
  flushSync(() => send(event));
  supplementAddRef.current?.focus();
};

// Clear off-file drafts on erase so a reused key cannot resurface old text.
useEffect(() => {
  const drop = () => setSupplementDoseDrafts({});
  window.addEventListener(DRAFTS_CLEARED_EVENT, drop);
  return () => window.removeEventListener(DRAFTS_CLEARED_EVENT, drop);
}, []);

useEffect(() => {
  if (!showSupplementDropdown) return;
  // Use pointerdown because WebKit’s tap adjustment can shift the mousedown target.
  const handleClickOutside = (e: PointerEvent) => {
    if (supplementDropdownRef.current && !supplementDropdownRef.current.contains(e.target as Node)) send({ type: 'pressedOutside' });
  };
  document.addEventListener('pointerdown', handleClickOutside);
  return () => document.removeEventListener('pointerdown', handleClickOutside);
}, [showSupplementDropdown]);

  const activeSupplements = supplements.filter(s => s.status === 'active');
  const layout = view?.layout ?? supplementLayout(activeSupplements.length);
  const started = new Map(view?.active.map(s => [s.key, s.startedDay]));
  // Pending edits win until the next saved screen. Hide a restarted row immediately.
  const stopped = view?.stopped.filter(s => !activeSupplements.some(a => a.supplementKey === s.key));
  const available = view?.choices.map(({ key, name, dose, unit }) => ({
    key, name, defaultDose: dose ?? undefined, defaultUnit: unit ?? undefined,
  })) ?? SUPPLEMENT_OPTIONS;
  const allOptions = available.filter(
    opt => !activeSupplements.some(s => s.supplementKey === opt.key),
  );
  const { options } = supplementSearchOptions(supplementSearch, allOptions, takenSupplementNames(supplements));
  const shownOptions = options.filter((o, i) => o.kind === 'custom' || i < 8);
  const addSupplement = (key: string, name: string, defaultDose?: number, defaultUnit?: string) => {
    setSupplementDoseDrafts(prev => ({ ...prev, [key]: undefined }));
    onSupplementChange(key, name, defaultDose ?? null, defaultUnit ?? null);
    closeSupplementAdd({ type: 'added' });
  };
  const addCustomSupplement = (name: string) => {
    const { supplementKey, supplementName } = customSupplementAdd(name, supplements);
    addSupplement(supplementKey, supplementName);
  };
  const choose = (option: typeof options[number]) => option.kind === 'choice'
    ? addSupplement(option.choice.key, option.choice.name, option.choice.defaultDose, option.choice.defaultUnit)
    : addCustomSupplement(option.name);

  const units: readonly string[] = view?.units ?? SUPPLEMENT_DOSE_UNITS;

  // `row` is the active row index. With stop set to 'row', the list supplies the tick and name.
  const takenRow = (s: ApiSupplement, row: number, stop: 'remove' | 'tick' | 'row') => {
    const kept = supplementDoseDrafts[s.supplementKey];
    const draft = kept?.save.kind === 'needsUnit' && s.doseUnit ? undefined : kept;
    const typed = draft && (draft.save.kind !== 'send' || draft.save.dose === s.doseValue) ? draft.text : undefined;
    const pending = draft?.save.kind === 'needsUnit' ? draft.save : undefined;
    const refused = draft?.save.kind === 'refused';
    const asked = !!pending && !!draft?.asked;
    const pick = (unit: string | null) => {
      if (!refused) setSupplementDoseDrafts(prev => ({ ...prev, [s.supplementKey]: undefined }));
      onSupplementChange(s.supplementKey, s.supplementName, pending?.dose ?? s.doseValue, unit);
    };
    // Wait until no press is under way: the question moves the list, and the click would be lost.
    const ask = () => setTimeout(() => {
      if (document.querySelector(':active')) ask();
      else setSupplementDoseDrafts(prev => prev[s.supplementKey]?.save === pending ? { ...prev, [s.supplementKey]: { ...prev[s.supplementKey]!, asked: true } } : prev);
    }, 50);
    // Only when the entry is finished: "5 g" is on the way to "5 gummies".
    const finish = () => { if (pending) { if (draft!.named) pick(draft!.named); else ask(); } };
    return <Fragment key={s.supplementKey}>
      <div className="supplement-row">
        {stop === 'tick' && <SupplementTick checked labelledBy={nameId(row)} onChange={(_, box) => stopOwn(s.supplementKey, box)}/>}
        <span className="supplement-name" id={nameId(row)} hidden={stop === 'row'}>{s.supplementName}</span>
        <div className="supplement-controls">
          <input
            // type="number" can turn "2,5" into 25 before our parser sees it.
            type="text"
            inputMode="decimal"
            className="supplement-dose"
            aria-labelledby={`${nameId(row)} ${wordId('dose')}`}
            placeholder="Dose"
            value={typed ?? s.doseValue ?? ''}
            aria-invalid={refused || undefined}
            aria-describedby={refused ? doseErrorId(row) : undefined}
            onChange={e => {
              const raw = e.target.value;
              const stored = s.doseValue ?? null;
              const start = draft ? draft.start : stored;
              let named: string | undefined;
              const number = numberText(raw, written => isDoseUnit(written, s.doseUnit) || (!s.doseUnit && !!(named = units.find(unit => isDoseUnit(written, unit)))));
              const save = withDoseUnit(supplementDoseSave(number, stored), s.doseUnit, stored, s.doseUnit || named);
              setSupplementDoseDrafts(prev => ({ ...prev, [s.supplementKey]: { text: raw, save, start, stored, named } }));
              if (save.kind !== 'send') {
                // Roll back our own partial dose for a missing unit, unparseable text or possible thousands grouping.
                // An out-of-range number alone keeps the last dose. Never undo an outside change.
                const mayGroupThousands = /[.,]\d{3}$/.test(asciiDigits(raw).trim());
                const rollBack = save.kind === 'needsUnit' || readNumericCell(asciiDigits(raw).trim()) === undefined || mayGroupThousands;
                if (rollBack && draft?.save.kind === 'send' && draft.save.dose === stored && stored !== start) {
                  onSupplementChange(s.supplementKey, s.supplementName, start, s.doseUnit);
                }
                return;
              }
              onSupplementChange(s.supplementKey, s.supplementName, save.dose, s.doseUnit);
            }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) finish(); }}
            onBlur={e => {
              setSupplementDoseDrafts(prev => {
                const draft = prev[s.supplementKey];
                return draft ? { ...prev, [s.supplementKey]: { ...draft, start: s.doseValue ?? null } } : prev;
              });
              // A tab switched blurs the box too, but keeps the cursor in it.
              if (document.activeElement !== e.currentTarget) finish();
            }}
          />
          <select
            className="supplement-unit"
            aria-labelledby={`${nameId(row)} ${wordId('unit')}`}
            disabled={refused}
            value={!s.doseUnit || units.includes(s.doseUnit) ? s.doseUnit ?? '' : OFF_LIST}
            aria-invalid={asked || undefined}
            aria-describedby={asked ? doseErrorId(row) : undefined}
            onChange={e => { if (e.target.value !== OFF_LIST) pick(e.target.value || null); }}
          >
            <option value="" disabled={s.doseValue != null}>Unit</option>
            {s.doseUnit && !units.includes(s.doseUnit) && <option value={OFF_LIST}>{s.doseUnit}</option>}
            {units.map(unit => <option key={unit} value={unit}>{unit}</option>)}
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
      {(asked || refused) && <span className="error-message" id={doseErrorId(row)} role="alert">
        {pending?.message ?? SUPPLEMENT_DOSE_REFUSED}
      </span>}
    </Fragment>;
  };
  const list = menu && shownSupplements(menu, supplements);
  const stopOwn = (key: string, box: HTMLInputElement) => {
    const ticks = [...(box.closest('.health-section')?.querySelectorAll<HTMLInputElement>('input.supplement-tick') ?? [])];
    const next = ticks[ticks.indexOf(box) + 1];
    flushSync(() => onSupplementDelete(key));
    (next?.isConnected ? next : supplementAddRef.current)?.focus();
  };
  const listed = (key: string) => !list || list.others.includes(key);

  const actions: SuggestedRowActions = {
    tick: row => {
      const before = view?.stopped.find(s => s.key === row.key);
      const preset = row.dose ? SUPPLEMENT_OPTIONS.find(o => o.key === row.key) : undefined;
      setSupplementDoseDrafts(prev => ({ ...prev, [row.key]: undefined }));
      if (before) onSupplementChange(row.key, before.name, before.dose, before.unit);
      else onSupplementChange(row.key, row.name, preset?.defaultDose ?? null, preset?.defaultUnit ?? null);
      // Never send a tick event for the drink. Its visibility depends on the health record.
      if (!row.product || eventProduct(row.product.product)) trackProductEvent('supplement_ticked');
    },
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

  return <>
    <div className="section-card">
      <section className="health-section" aria-label={SUPPLEMENT_TEXT.title}>
        <span hidden id={wordId('dose')}>dose</span>
        <span hidden id={wordId('unit')}>dose unit</span>
        <span hidden id={wordId('remove')}>Remove</span>
        {list && <SuggestedSupplements list={list} actions={actions}/>}
        {activeSupplements.map((s, row) => listed(s.supplementKey) && takenRow(s, row, list ? 'tick' : 'remove'))}

        {!list && stoppedRows}

        <div className="supplement-add mh-add-test" ref={supplementDropdownRef} onBlur={e => {
          // On iPhone the input blurs first. Closing during a press moves the next card under the finger.
          if (addingSupplement && !e.currentTarget.contains(e.relatedTarget as Node | null)) flushSync(() => send({ type: 'focusLeft' }));
        }} onKeyDown={e => { if (e.key === 'Escape' && addingSupplement) closeSupplementAdd({ type: 'escaped' }); }}>
          {!addingSupplement ? (
            <button ref={supplementAddRef} type="button" className="alr-add-btn" onClick={() => {
              // Focus synchronously inside the tap handler so mobile browsers open the keyboard.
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
              const typed = typedSupplementName(supplementSearch);
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !typed) return;
              e.preventDefault();
              const pick = options.find(o => o.kind === 'choice' && supplementNameKey(o.choice.name) === supplementNameKey(typed)) ?? options[0];
              if (pick) choose(pick);
            }}
          />
          {showSupplementDropdown && shownOptions.length > 0 && (
            // Choose on touchend and suppress the follow-up click. WebKit tap adjustment
            // or the closing keyboard can redirect it.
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
      </section>
    </div>
    {list?.lines.map(line => <p key={line} className="us-ownership no-print">{line}</p>)}
  </>;
}
