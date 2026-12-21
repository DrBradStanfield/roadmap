// US-06 AC26, AC27 (a supplement's dose) and AC1a, AC29, AC31, AC36 (a typed supplement's name and the add search): the rules
// a supplement's dose box and the add search run, stated once and pinned by __fixtures__/supplement-sheet-cases.json. The
// web's SupplementsSection.tsx calls them; the iPhone asks supplementDoseSave and supplementSearchOptions through the
// engine's optional doors supplementDoseSaveJson (US-06 AC35) and supplementSearchJson (AC36). SupplementSheetTableTests.swift
// replays the table through the engine.
import { supplementNameCut, supplementNameKey } from './input-form';
import { parseLocalisedNumber } from './parseNumber';
import { isTypedSupplementDoseAllowed } from './supplement-dose';

/** What Save does with the dose box's text: send this dose (null: no dose), or send nothing and say why. */
export type DoseSave = { kind: 'send'; dose: number | null } | { kind: 'refused' };

/** A box still showing the stored dose sends it as stored, never checked or rewritten (AC26); an empty box is no dose;
 *  any other text is sent only if the typed-dose rule allows it (AC27). `shown`: the text the box was filled with for the
 *  stored dose, by default as JavaScript prints it; the iPhone sends its own (it prints a dose below 0.0001 or from 1e15
 *  in exponent form). Pure. */
export function supplementDoseSave(text: string, stored: number | null, shown = stored === null ? '' : String(stored)): DoseSave {
  if (text === shown) return { kind: 'send', dose: stored };
  if (!isTypedSupplementDoseAllowed(text)) return { kind: 'refused' };
  return { kind: 'send', dose: parseLocalisedNumber(text) ?? null };
}

/** The name a typed search adds: trimmed, cut to its first 100 code points (`supplementNameCut`), then trimmed again, as
 *  `customSupplementMatch` reads it. Pure. */
export function typedSupplementName(search: string): string {
  return supplementNameCut(search.trim()).trim();
}

/** Where a typed name stands (US-06 AC1a, AC29, AC31), compared by `supplementNameKey`: nothing typed; a listed choice's
 *  name; a supplement taken now, already recorded, whose add would change nothing (`supplementTaken`); or a new name. */
export type TypedSupplementState = 'empty' | 'listed' | 'recorded' | 'new';

/** One row of the add search, in the order drawn: a listed choice, or the typed name added as the person's own. */
export type SupplementSearchOption<C> = { kind: 'choice'; choice: C } | { kind: 'custom'; name: string };

/** The add search's rows for `search`, on both clients (US-06 AC36): the choices whose name holds the typed name, in
 *  list order (every choice while nothing is typed), then the typed name last, only when it is new. `choices`: the
 *  choices not taken now; `taken`: `takenSupplementNames`. Pure. */
export function supplementSearchOptions<C extends { name: string }>(search: string, choices: readonly C[], taken: readonly string[]):
  { state: TypedSupplementState; options: SupplementSearchOption<C>[] } {
  const name = typedSupplementName(search);
  const key = supplementNameKey(name);
  const same = (n: string) => supplementNameKey(n) === key;
  // A choice whose name the person already takes under another key (a typed "Taurine" before the list had a Taurine row)
  // is not offered again, so it cannot be added twice (US-80 AC25).
  const takenKeys = new Set(taken.map(supplementNameKey));
  const open = choices.filter((c) => !takenKeys.has(supplementNameKey(c.name)));
  const state = name === '' ? 'empty' : open.some((c) => same(c.name)) ? 'listed' : taken.some(same) ? 'recorded' : 'new';
  const matches = name === '' ? open : open.filter((c) => supplementNameKey(c.name).includes(key));
  const options: SupplementSearchOption<C>[] = matches.map((choice) => ({ kind: 'choice', choice }));
  return { state, options: state === 'new' ? [...options, { kind: 'custom', name }] : options };
}
