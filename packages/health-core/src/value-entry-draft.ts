/**
 * The value page's Add form draft as one named state (web: ValuePage and its AddValue; the
 * iPhone's ValueEntrySheet holds the same sheet), changed only through the pure `transition`.
 * The page sends the events and does the work: the save, the focus, what is said.
 *
 * - `opened`: the reading a history row's Correct opened the form at, or null (US-03 AC10).
 * - `entry`, how far entry has gone:
 *   - blank: nothing picked or typed. The boxes follow the record's rows on `day` (US-03 AC13).
 *   - seen: a day picked, opened by Correct, or read again after a `changed` refusal. The rows
 *     the form expects and the erase it began under are frozen (US-03 AC8, US-16 AC2a).
 *   - typed: as seen, plus what was typed in each box (null: untouched, which shows the day's
 *     saved half) and the unit it was typed in (US-05 AC2). A core value is typed in `text`.
 * - `form` counts the forms built: a Correct that opens another reading's id builds a new one
 *   (the page keys the form on it). `press` counts Correct presses. A save names both as they
 *   were at its press, so a save from a form since replaced changes nothing, and one whose
 *   reading's Correct was pressed again meanwhile clears the entry but keeps the reading open.
 */
import type { CellUnit } from './cell-unit';
import type { DayReading } from './day-readings';
import type { ApiMeasurement } from './mappings';

/** The rows the form expects under its day, one per metric, and the erase it began under. */
export interface Frozen { day: string; rows: Array<ApiMeasurement | null>; erase: string }

export type DraftEntry =
  | { phase: 'blank'; day: string }
  | { phase: 'seen'; seen: Frozen }
  | { phase: 'typed'; seen: Frozen; text: string | null; dia: string | null; typedIn: CellUnit };

export interface ValueEntryDraft {
  opened: DayReading | null;
  form: number;
  press: number;
  entry: DraftEntry;
}

/** `rows` and `erase` are the record's rows on the event's day and the erase shown now; each
 *  is taken only where the entry has not frozen its own yet. */
export type DraftEvent =
  | { type: 'opened'; reading: DayReading; rows: Array<ApiMeasurement | null>; erase: string } // a history row's Correct
  | { type: 'dayPicked'; day: string; rows: Array<ApiMeasurement | null>; erase: string }
  | { type: 'typed'; box: 'text' | 'dia'; value: string; rows: Array<ApiMeasurement | null>; erase: string; unit: CellUnit }
  | { type: 'unitChanged'; unit: CellUnit }
  | { type: 'refused'; form: number; rows: Array<ApiMeasurement | null>; erase: string } // the save answered `changed`
  | { type: 'saved'; form: number; press: number; today: string }; // the save landed ok

/** A closed form on `day`, as the page opens. */
export const draftOn = (day: string): ValueEntryDraft => ({ opened: null, form: 0, press: 0, entry: { phase: 'blank', day } });

/** The form's day. */
export const draftDay = (entry: DraftEntry) => (entry.phase === 'blank' ? entry.day : entry.seen.day);

/** True when the text typed is in another unit than `unit`, so it must go (US-05 AC2). */
export const typedInOther = (entry: DraftEntry, unit: CellUnit) => entry.phase === 'typed' && entry.typedIn !== unit;

const withEntry = (state: ValueEntryDraft, entry: DraftEntry): ValueEntryDraft => ({ ...state, entry });

/** The same state back means the event changed nothing. */
export function transition(state: ValueEntryDraft, event: DraftEvent): ValueEntryDraft {
  const { entry } = state;
  switch (event.type) {
    case 'opened': {
      const press = state.press + 1;
      // The same reading's Correct again keeps the form and what is typed in it.
      if (state.opened?.id === event.reading.id) return { ...state, opened: event.reading, press };
      const seen = { day: event.reading.day, rows: event.rows, erase: event.erase };
      return { opened: event.reading, form: state.form + 1, press, entry: { phase: 'seen', seen } };
    }
    case 'dayPicked': {
      if (entry.phase === 'blank') return withEntry(state, { phase: 'seen', seen: { day: event.day, rows: event.rows, erase: event.erase } });
      const seen = entry.seen.day === event.day ? entry.seen : { day: event.day, rows: event.rows, erase: entry.seen.erase };
      if (entry.phase === 'seen') return seen === entry.seen ? state : withEntry(state, { phase: 'seen', seen });
      // A typed number is never shown beside another day's: its untouched partner empties (US-03 AC13).
      const lone = (entry.text === null) !== (entry.dia === null);
      return withEntry(state, { ...entry, seen, ...(lone ? { text: entry.text ?? '', dia: entry.dia ?? '' } : {}) });
    }
    case 'typed': {
      const { box, value } = event;
      if (entry.phase === 'typed') return withEntry(state, box === 'text' ? { ...entry, text: value } : { ...entry, dia: value });
      const seen = entry.phase === 'seen' ? entry.seen : { day: entry.day, rows: event.rows, erase: event.erase };
      return withEntry(state, { phase: 'typed', seen, text: box === 'text' ? value : null, dia: box === 'dia' ? value : null, typedIn: event.unit });
    }
    case 'unitChanged':
      return entry.phase === 'typed' && typedInOther(entry, event.unit) ? withEntry(state, { phase: 'seen', seen: entry.seen }) : state;
    case 'refused': {
      if (event.form !== state.form) return state;
      if (entry.phase === 'blank') return withEntry(state, { phase: 'seen', seen: { day: entry.day, rows: event.rows, erase: event.erase } });
      return withEntry(state, { ...entry, seen: { ...entry.seen, rows: event.rows } });
    }
    case 'saved': {
      if (event.form !== state.form) return state;
      const blank: DraftEntry = { phase: 'blank', day: event.today };
      // Correct pressed again since this save's press: the form stays, on that reading.
      if (event.press !== state.press || !state.opened) return withEntry(state, blank);
      return { opened: null, form: state.form + 1, press: state.press, entry: blank };
    }
  }
}
