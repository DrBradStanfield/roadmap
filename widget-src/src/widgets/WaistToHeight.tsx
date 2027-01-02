// Never save a half-typed number. A later change the same day corrects today's row.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { heightWeightCheck } from '@roadmap/health-core/height-weight-check';
import { localDay } from '@roadmap/health-core/merge';
import { type UnitSystem } from '@roadmap/health-core/units';
import { getDisplayLabel } from '@roadmap/health-core/units-display';
import { formatShortDate } from '../lib/constants';
import { trackProductEvent } from '../lib/server-api';
import { useDebouncedSave } from '../lib/useDebouncedSave';
import { useSaveOnLeave } from '../lib/useSaveOnLeave';
import { useOnPageHide } from '../lib/page-hide';
import { AFTER, jumpTo, leftover } from '../lib/after-jump';
import { refuseTypedPast } from '../lib/blood-test-cell';
import { HeightBoxes, HeightWeightCheck } from '../components/HeightField';
import { useAutoAdvance } from '../lib/useAutoAdvance';
import { recordDays, recordMeasured, resultsFor, safeHref, startingUnits } from './body-measures';
import { FIELDS, INPUT_OF, boxesFor, partNumber, readBox, readBoxes, switchBoxes, typed, type Boxes, type Field, type Part } from './boxes';
import { pageView, useWidgetSave } from './useWidgetSave';
import { FollowErase } from './FollowErase';
import { ResultsView } from './WidgetResults';

export interface WidgetProps {
  nextUrl?: string;
  nextLabel?: string;
  navigate?: (href: string) => void;
}

export const NEXT_STEP_DEFAULT = 'Next step';
const LABEL: Record<Field, string> = { height: 'Height', weight: 'Weight', waist: 'Waist' };

const UNIT_CHOICES: ReadonlyArray<[UnitSystem, string]> = [['si', 'Metric'], ['conventional', 'US']];

function fromDay(day: string | undefined): string | null {
  if (!day || day === localDay(new Date())) return null;
  return `from ${formatShortDate(day)}`;
}

export function WaistToHeightWidget(props: WidgetProps) {
  // Count once across blocks, above FollowErase. Starting over after an erase
  // is the same page view.
  useEffect(() => {
    if (pageView.mounted++ === 0) { pageView.savedCounted = false; trackProductEvent('waist_widget_viewed'); }
    return () => { pageView.mounted--; };
  }, []);
  return <FollowErase><WaistToHeightForm {...props} /></FollowErase>;
}

function WaistToHeightForm({ nextUrl, nextLabel, navigate = (href) => window.location.assign(href) }: WidgetProps) {
  const id = useId();
  const [system, setSystem] = useState<UnitSystem>(startingUnits);
  const [boxes, setBoxes] = useState<Boxes>(() => boxesFor(recordMeasured(), system));
  const [days, setDays] = useState(recordDays);
  // Boxes whose errors show after leaving or pressing Enter.
  const [left, setLeft] = useState<ReadonlySet<Field>>(new Set());
  // Current boxes and units for a save that ends after more typing.
  const now = useRef({ boxes, system });
  now.current = { boxes, system };
  // Which input takes focus after Enter with errors.
  const focusTo = useRef<string | null>(null);
  const heightTimer = useDebouncedSave(500);
  const advanceToWaist = useAutoAdvance();
  const dayRow = useRef<HTMLDivElement>(null);
  // Saves valid entries in fields and retries any that did not save before.
  const save = useWidgetSave({ now, setBoxes, setDays });

  const ids = { height: `${id}-height`, feet: `${id}-feet`, inches: `${id}-inches`, weight: `${id}-weight`, waist: `${id}-waist` };
  const read = useMemo(() => readBoxes(boxes, system), [boxes, system]);
  const results = useMemo(() => {
    const { heightCm, weightKg, waistCm } = read.values;
    return heightCm !== undefined && (weightKg !== undefined || waistCm !== undefined) ? resultsFor(read.values, system) : null;
  }, [read, system]);

  useEffect(() => {
    if (!focusTo.current) return;
    document.getElementById(focusTo.current)?.focus();
    focusTo.current = null;
  }, [left]);

  // A height still waiting on its timer goes with weight and waist.
  useSaveOnLeave(dayRow, () => { heightTimer.cancel(); void save(FIELDS); });
  // A closing tab fires no leave. Save pending height on any hide,
  // weight and waist on close only.
  useOnPageHide((closing) => {
    const waiting = heightTimer.take();
    if (closing || waiting) void save(closing ? FIELDS : ['height'], true);
  });
  // Stay on the page and keep drafts if the save did not keep everything.
  const follow = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    const href = e.currentTarget.getAttribute('href')!;
    heightTimer.cancel();
    if (await save(FIELDS)) navigate(href);
  };

  const edit = (field: Field, part: Part = 'text') => (value: string) => {
    setBoxes((prev) => ({ ...prev, [field]: typed(prev[field], part, value, system) }));
    setLeft((prev) => (prev.has(field) ? new Set([...prev].filter((f) => f !== field)) : prev));
    if (field === 'height') heightTimer.schedule(() => { void save(['height']); });
  };
  // A lone 1 could start 10 or 11 inches. Otherwise move focus on the same
  // keystroke so the next digit lands in the waist.
  const heightTyped = (part: Part, value: string, moves = true) => {
    const height = readBoxes({ ...boxes, height: typed(boxes.height, part, value, system) }, system);
    const valid = height.values.heightCm !== undefined && !height.errors.heightCm;
    const complete = system === 'si' ? /^\d{3}$/.test(value)
      : part === 'inches' && !!partNumber('inches', value);
    advanceToWaist(moves && complete && valid ? { ambiguous: system === 'conventional' && value === '1', advance: () => jumpTo(document.getElementById(ids.waist) as HTMLInputElement | null, system === 'si' ? AFTER.cm : AFTER.inches) } : null);
  };
  // Keep a refused paste or drop as given. Never read it as a number.
  const refused = (part: 'feet' | 'inches', text: string) => {
    advanceToWaist(null);
    edit('height', part === 'feet' ? 'text' : 'inches')(text);
    leave('height')();
  };
  const leave = (field: Field) => () => setLeft((prev) => (prev.has(field) ? prev : new Set([...prev, field])));
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    heightTimer.cancel();
    advanceToWaist(null);
    const first = FIELDS.find((f) => read.parts[f]);
    focusTo.current = !first ? null : first === 'height' && system === 'conventional' ? (read.parts.height === 'inches' ? ids.inches : ids.feet) : ids[first];
    setLeft(new Set(FIELDS));
    void save(FIELDS);
  };

  const switchUnits = (to: UnitSystem) => {
    if (to === system) return;
    setBoxes(switchBoxes(boxes, system, to));
    setSystem(to);
  };
  const unitKeys = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const to = system === 'si' ? 'conventional' : 'si';
    switchUnits(to);
    e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-unit="${to}"]`)?.focus();
  };

  // The question waits until a typed box is left, or its height has saved.
  const settled = (['height', 'weight'] as const).every((field) => left.has(field) || !read.entered.has(field));
  const href = safeHref(nextUrl);
  const errorId = (field: Field) => `${id}-${field}-error`;
  const errorOf = (field: Field) => (left.has(field) ? read.errors[INPUT_OF[field]] : undefined);
  const described = (field: Field, extra?: string) => [errorOf(field) ? errorId(field) : '', extra ?? ''].filter(Boolean).join(' ') || undefined;
  const dayNote = (field: Field) => {
    if (field === 'height') return null;
    const reading = readBox(field, boxes[field], system);
    return reading.kind === 'value' && !reading.entered ? fromDay(days[field as 'weight' | 'waist']) : null;
  };
  const box = (field: 'weight' | 'waist', optional: boolean) => {
    const note = dayNote(field);
    const noteId = `${id}-${field}-day`;
    const error = errorOf(field);
    return (
      <div className="health-field">
        <label htmlFor={ids[field]}>{LABEL[field]} <span>({getDisplayLabel(field, system)})</span>{optional && <> <small>(optional)</small></>}</label>
        <input id={ids[field]} type="text" inputMode="decimal" pattern="[0-9.,]*" autoComplete="off"
          value={boxes[field].text} onChange={(e) => { if (!leftover(e.target.value)) edit(field)(e.target.value); }}
          // Stopped before it goes in, or the "cm" of a height would replace the waist on record.
          onBeforeInput={(e: React.FormEvent<HTMLInputElement> & { data?: string }) => (leftover(e.data ?? '') ? e.preventDefault() : refuseTypedPast('value')(e))} onBlur={leave(field)}
          onKeyDown={enter}
          aria-invalid={!!error} aria-describedby={described(field, note ? noteId : undefined)} />
        {note && <span id={noteId} className="hr-widget-day">{note}</span>}
        {error && <span id={errorId(field)} className="error-message">{error}</span>}
      </div>
    );
  };

  return (
    <form className="hr-widget-form" onSubmit={(e) => e.preventDefault()} noValidate>
      <div className="hr-widget-top">
        <HeightBoxes
          unitSystem={system}
          pill={false}
          ids={{ cm: ids.height, feet: ids.feet, inches: ids.inches }}
          attention={false}
          error={errorOf('height')}
          invalid={false}
          cm={boxes.height.text}
          onCm={(v, moves) => { edit('height')(v); heightTyped('text', v, moves); }}
          onCmBlur={leave('height')}
          feet={boxes.height.text}
          inches={boxes.height.inches}
          onFeet={(v) => { if (v !== v.trim()) { refused('feet', v); return; } edit('height', 'text')(v); heightTyped('text', v); }}
          onInches={(v, moves) => { if (v !== v.trim()) { refused('inches', v); return; } edit('height', 'inches')(v); heightTyped('inches', v, moves); }}
          onPairLeave={leave('height')}
          onKeyDown={enter}
          onRefused={refused}
        />
        <div className="hr-widget-units" role="radiogroup" aria-label="Units">
          {UNIT_CHOICES.map(([unit, label]) => (
            <button key={unit} type="button" role="radio" aria-checked={system === unit} tabIndex={system === unit ? 0 : -1} data-unit={unit}
              className={`hr-widget-unit${system === unit ? ' hr-widget-unit--active' : ''}`} onClick={() => switchUnits(unit)} onKeyDown={unitKeys}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="hr-widget-row" ref={dayRow}>
        {box('waist', false)}
        {box('weight', true)}
      </div>
      <HeightWeightCheck question={settled ? heightWeightCheck(read.values.heightCm, read.values.weightKg) : null} />
      <ResultsView results={results} />
      {results && href && <a className="hr-widget-next" href={href} onClick={follow}>{nextLabel?.trim() || NEXT_STEP_DEFAULT}</a>}
    </form>
  );
}
