// Return the original form number with each save result.
// A late save must never change a replacement form.
import type { CellUnit } from './cell-unit';
import type { DayReading } from './day-readings';
import type { ApiMeasurement } from './mappings';

// Freeze one expected row per metric and the erase value from when entry began.
export interface Frozen { day: string; rows: Array<ApiMeasurement | null>; erase: string }

export type DraftEntry =
  | { phase: 'blank'; day: string }
  | { phase: 'seen'; seen: Frozen }
  | { phase: 'typed'; seen: Frozen; text: string | null; dia: string | null; typedIn: CellUnit };

export interface ValueEntryDraft {
  opened: DayReading | null;
  form: number;
  entry: DraftEntry;
}

// Pass the event day's rows and current erase value; frozen values are kept.
export type DraftEvent =
  | { type: 'opened'; reading: DayReading; rows: Array<ApiMeasurement | null>; erase: string } // Correct from history
  | { type: 'dayPicked'; day: string; rows: Array<ApiMeasurement | null>; erase: string }
  | { type: 'typed'; box: 'text' | 'dia'; value: string; rows: Array<ApiMeasurement | null>; erase: string; unit: CellUnit }
  | { type: 'unitConfirmed'; unit: CellUnit }
  | { type: 'unitChanged'; unit: CellUnit }
  | { type: 'refused'; form: number; rows: Array<ApiMeasurement | null>; erase: string } // Save returned `changed`.
  | { type: 'saved'; form: number; today: string };

export const draftOn = (day: string): ValueEntryDraft => ({ opened: null, form: 0, entry: { phase: 'blank', day } });

export const draftDay = (entry: DraftEntry) => (entry.phase === 'blank' ? entry.day : entry.seen.day);

// Discard typed text when its unit changes.
export const typedInOther = (entry: DraftEntry, unit: CellUnit) => entry.phase === 'typed' && entry.typedIn !== unit;

const withEntry = (state: ValueEntryDraft, entry: DraftEntry): ValueEntryDraft => ({ ...state, entry });

export function transition(state: ValueEntryDraft, event: DraftEvent): ValueEntryDraft {
  const { entry } = state;
  switch (event.type) {
    case 'opened': {
      // Reopening the same reading must preserve unsaved input.
      if (state.opened?.id === event.reading.id) return { ...state, opened: event.reading };
      const seen = { day: event.reading.day, rows: event.rows, erase: event.erase };
      return { opened: event.reading, form: state.form + 1, entry: { phase: 'seen', seen } };
    }
    case 'dayPicked': {
      if (entry.phase === 'blank') return withEntry(state, { phase: 'seen', seen: { day: event.day, rows: event.rows, erase: event.erase } });
      const seen = entry.seen.day === event.day ? entry.seen : { day: event.day, rows: event.rows, erase: entry.seen.erase };
      if (entry.phase === 'seen') return seen === entry.seen ? state : withEntry(state, { phase: 'seen', seen });
      // Null means untouched and shows the saved value. Never pair typed input with another day's value.
      const lone = (entry.text === null) !== (entry.dia === null);
      return withEntry(state, { ...entry, seen, ...(lone ? { text: entry.text ?? '', dia: entry.dia ?? '' } : {}) });
    }
    case 'typed': {
      const { box, value } = event;
      if (entry.phase === 'typed') return withEntry(state, box === 'text' ? { ...entry, text: value } : { ...entry, dia: value });
      const seen = entry.phase === 'seen' ? entry.seen : { day: entry.day, rows: event.rows, erase: event.erase };
      return withEntry(state, { phase: 'typed', seen, text: box === 'text' ? value : null, dia: box === 'dia' ? value : null, typedIn: event.unit });
    }
    case 'unitConfirmed':
      return entry.phase === 'typed' ? withEntry(state, { ...entry, typedIn: event.unit }) : state;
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
      if (!state.opened) return withEntry(state, blank);
      return { opened: null, form: state.form + 1, entry: blank };
    }
  }
}
