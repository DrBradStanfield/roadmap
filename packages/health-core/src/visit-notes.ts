/**
 * Notes for a doctor visit (US-78): the person's list of questions, changed only through a pure
 * `transition(notes, event)` (the mode rule, .claude/skills/untangle). A question guide adds or removes its fixed
 * line; the person adds, ticks and removes their own. It takes no record and imports nothing: no item is added,
 * ordered, marked or worded by a value (US-78 AC3). An event that would break a rule changes nothing and the same
 * notes come back. The iPhone port replays `__fixtures__/visit-notes-cases.json`, generated from this file.
 */

/** The four question guides (the iPhone's `QuestionCard` ids). */
export type VisitGuide = 'weight-sugar' | 'apob' | 'blood-pressure' | 'protein';

/** Each guide's line in the notes, fixed and the same for everyone (Brad 2026-12-11). */
export const VISIT_QUESTIONS: Readonly<Record<VisitGuide, string>> = {
  'weight-sugar': 'Ask about weight & blood sugar options (including GLP-1s)',
  apob: 'Ask about lowering ApoB & cholesterol (including statins)',
  'blood-pressure': 'Ask about blood pressure goals and options',
  protein: 'Ask about daily protein needs',
};

/** An own question's longest text, counted in Unicode code points (a Swift port counts `unicodeScalars`). */
export const MAX_OWN_TEXT = 200;
export const MAX_ITEMS = 30;

export type VisitItem = { id: string; done: boolean } & ({ kind: 'guide'; guide: VisitGuide } | { kind: 'own'; text: string });
export interface VisitNotes { items: VisitItem[] }

/** `ownAdded` brings its own id (the caller mints it); `checked` sets the tick, so a repeat changes nothing. */
export type VisitEvent =
  | { type: 'guideToggled'; guide: VisitGuide }
  | { type: 'ownAdded'; id: string; text: string }
  | { type: 'checked'; id: string; done: boolean }
  | { type: 'removed'; id: string }
  | { type: 'erased' };

export const EMPTY_VISIT_NOTES: VisitNotes = { items: [] };

/** A guide's item id: one item per guide. */
export const guideItemId = (guide: VisitGuide): string => `guide:${guide}`;

function added(notes: VisitNotes, item: VisitItem): VisitNotes {
  if (notes.items.length >= MAX_ITEMS || notes.items.some((i) => i.id === item.id)) return notes;
  return { items: [...notes.items, item] };
}

function without(notes: VisitNotes, id: string): VisitNotes {
  return notes.items.some((i) => i.id === id) ? { items: notes.items.filter((i) => i.id !== id) } : notes;
}

export function transition(notes: VisitNotes, event: VisitEvent): VisitNotes {
  switch (event.type) {
    case 'guideToggled': {
      const held = notes.items.find((i) => i.kind === 'guide' && i.guide === event.guide);
      return held ? without(notes, held.id) : added(notes, { id: guideItemId(event.guide), done: false, kind: 'guide', guide: event.guide });
    }
    case 'ownAdded': {
      const text = event.text.trim();
      if (!text || Array.from(text).length > MAX_OWN_TEXT) return notes;
      return added(notes, { id: event.id, done: false, kind: 'own', text });
    }
    case 'checked': {
      const at = notes.items.findIndex((i) => i.id === event.id);
      if (at < 0 || notes.items[at].done === event.done) return notes;
      return { items: notes.items.map((i, n) => (n === at ? { ...i, done: event.done } : i)) };
    }
    case 'removed':
      return without(notes, event.id);
    case 'erased':
      return notes.items.length ? EMPTY_VISIT_NOTES : notes;
  }
}
