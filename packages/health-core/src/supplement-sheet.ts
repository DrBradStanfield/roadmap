// US-06 AC26, AC27 (a supplement's dose) and AC1a, AC29, AC31 (a typed supplement's name): the rules a supplement's dose box and
// the add search run, stated once and pinned by __fixtures__/supplement-sheet-cases.json. The web's SupplementsSection.tsx
// calls them; the iPhone asks supplementDoseSave through the engine's supplementDoseSaveJson door (US-06 AC35); its twins
// AddSupplementSheet.typedName, .nameKey and .canAdd run as typed. SupplementSheetTableTests.swift replays the table.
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

/** Whether Add shows for a typed name: not empty, and not a listed choice or a supplement taken now by
 *  `supplementNameKey` (`supplementTaken`: an add of either would change nothing). `taken`: `takenSupplementNames`. Pure. */
export function canAddTypedSupplement(typed: string, choices: readonly string[], taken: readonly string[]): boolean {
  const name = supplementNameKey(typed);
  return typed !== '' && ![...choices, ...taken].some((n) => supplementNameKey(n) === name);
}
