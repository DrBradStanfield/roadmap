import { supplementNameCut, supplementNameKey } from './input-form';
import { parseLocalisedNumber } from './parseNumber';
import { isTypedSupplementDoseAllowed } from './supplement-dose';

export type DoseSave = { kind: 'send'; dose: number | null } | { kind: 'refused' };

// Never check or rewrite an unchanged stored dose. `shown` is the text the box was filled with.
// The iPhone prints doses below 0.0001 or from 1e15 in exponent form.
export function supplementDoseSave(text: string, stored: number | null, shown = stored === null ? '' : String(stored)): DoseSave {
  if (text === shown) return { kind: 'send', dose: stored };
  if (!isTypedSupplementDoseAllowed(text)) return { kind: 'refused' };
  return { kind: 'send', dose: parseLocalisedNumber(text) ?? null };
}

export function withDoseUnit(save: DoseSave, unit: string | null | undefined, stored: number | null, previousUnit?: string | null) {
  if (save.kind === 'send' && save.dose !== null && unit !== undefined && !unit && (save.dose !== stored || previousUnit)) {
    return { kind: 'needsUnit', dose: save.dose, message: 'Choose a unit.' } as const;
  }
  return save;
}

export function typedSupplementName(search: string): string {
  return supplementNameCut(search.trim()).trim();
}

// A listed row's "Which one?" box. Emptied, it goes back to the row's own name.
export function whichOneName(typed: string, own: string): string {
  return typedSupplementName(typed) || own;
}

// `recorded` means a supplement taken now whose add would change nothing.
export type TypedSupplementState = 'empty' | 'listed' | 'recorded' | 'new';

export type SupplementSearchOption<C> = { kind: 'choice'; choice: C } | { kind: 'custom'; name: string };

// `choices` excludes supplements taken now. `taken` holds their names.
export function supplementSearchOptions<C extends { name: string }>(search: string, choices: readonly C[], taken: readonly string[]):
  { state: TypedSupplementState; options: SupplementSearchOption<C>[] } {
  const name = typedSupplementName(search);
  const key = supplementNameKey(name);
  const same = (n: string) => supplementNameKey(n) === key;
  // The person may already take a choice under another key. Never offer it twice.
  const takenKeys = new Set(taken.map(supplementNameKey));
  const open = choices.filter((c) => !takenKeys.has(supplementNameKey(c.name)));
  const state = name === '' ? 'empty' : open.some((c) => same(c.name)) ? 'listed' : taken.some(same) ? 'recorded' : 'new';
  const matches = name === '' ? open : open.filter((c) => supplementNameKey(c.name).includes(key));
  const options: SupplementSearchOption<C>[] = matches.map((choice) => ({ kind: 'choice', choice }));
  return { state, options: state === 'new' ? [...options, { kind: 'custom', name }] : options };
}
