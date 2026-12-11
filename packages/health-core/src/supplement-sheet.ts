// US-06 AC26, AC27 (a supplement's dose) and AC1a, AC29, AC31 (a typed supplement's name): the rules a supplement's dose box and
// the add search run, stated once and pinned by __fixtures__/supplement-sheet-cases.json. The web's SupplementsSection.tsx
// calls them; the iPhone's twins are SupplementSheet.doseSave, AddSupplementSheet.typedName, .nameKey and .canAdd,
// replayed against the table by SupplementSheetTableTests.swift.
import { supplementNameCut } from './input-form';
import { parseLocalisedNumber } from './parseNumber';
import { isTypedSupplementDoseAllowed } from './supplement-dose';

/** What Save does with the dose box's text: send this dose (null: no dose), or send nothing and say why. */
export type DoseSave = { kind: 'send'; dose: number | null } | { kind: 'refused' };

/** A box still showing the stored dose sends it as stored, never checked or rewritten (AC26); an empty box is no dose;
 *  any other text is sent only if the typed-dose rule allows it (AC27). The stored dose shows as JavaScript prints it,
 *  which matches the iPhone's box for doses from 0.0001 to 99999. Pure. */
export function supplementDoseSave(text: string, stored: number | null): DoseSave {
  if (text === (stored === null ? '' : String(stored))) return { kind: 'send', dose: stored };
  if (!isTypedSupplementDoseAllowed(text)) return { kind: 'refused' };
  return { kind: 'send', dose: parseLocalisedNumber(text) ?? null };
}

/** The name a typed search adds: trimmed, cut to its first 100 code points (`supplementNameCut`), then trimmed again, as
 *  `customSupplementMatch` reads it. Pure. */
export function typedSupplementName(search: string): string {
  return supplementNameCut(search.trim()).trim();
}

/** What two supplement names are compared by (US-06 AC31): canonical decomposition (NFD), so an accent typed as one
 *  character or as a letter and a combining mark is the same; then lower case and upper case, so case is ignored and
 *  "ß", "ẞ" and "ss" match; then NFD again. Accents are kept ("Cafeine" is not "Caféine") and nothing else folds.
 *  The iPhone's twin is AddSupplementSheet.nameKey; the case table pins both. Pure. */
export function supplementNameKey(name: string): string {
  return name.normalize('NFD').toLowerCase().toUpperCase().normalize('NFD');
}

/** Whether Add shows for a typed name: not empty, and not a listed choice or a supplement taken now by
 *  `supplementNameKey` (`supplementTaken`: an add of either would change nothing). `taken`: `takenSupplementNames`. Pure. */
export function canAddTypedSupplement(typed: string, choices: readonly string[], taken: readonly string[]): boolean {
  const name = supplementNameKey(typed);
  return typed !== '' && ![...choices, ...taken].some((n) => supplementNameKey(n) === name);
}
