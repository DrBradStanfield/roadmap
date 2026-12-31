import { REDUCE_ALCOHOL_ID } from './suggestions-lifestyle-always';
import type { AlcoholAnswer } from './types';

export const ALCOHOL_OPTIONS: ReadonlyArray<{ value: AlcoholAnswer; label: string }> = [
  { value: 'none', label: "I don't drink" },
  { value: 'drinks', label: 'I drink' },
];

export const ALCOHOL_UNANSWERED = 'Not answered';

export const ALCOHOL_DISMISS = 'Dismiss';

/** A null answer is "I still drink", which saves nothing. */
export const alcoholChoices = (drinks: boolean): Array<{ label: string; answer: AlcoholAnswer | null }> => (drinks
  ? [{ label: "I've stopped", answer: 'none' }, { label: 'I still drink', answer: null }]
  : ALCOHOL_OPTIONS.map(({ value, label }) => ({ label, answer: value })));

export const alcoholQuestionTitle = (drinks: boolean) => (drinks ? 'Do you still drink alcohol?' : 'Do you drink alcohol?');

// Only cloud records sync across devices. Mention About you only where it has an Alcohol row.
export const alcoholQuestionMessage = (drinks: boolean, { inCloud, aboutYouRow }: { inCloud: boolean; aboutYouRow?: boolean }) => (drinks
  ? 'Tell us if this has changed.'
  : `Your answer is kept in your record${inCloud ? ', so your plan follows it on every device' : ''}.${aboutYouRow ? ' You can change it in About you.' : ''}`);

export const stillDrinkLine = (aboutYouRow?: boolean) => `This stays on your plan because the advice applies to anyone who drinks.${aboutYouRow ? ' You can change your answer in About you.' : ''}`;

/** `aboutYouRow`: My health opens About you itself, as on Android. The iPhone keeps it in Settings. */
export const appAlcoholQuestion = (answer: AlcoholAnswer | undefined, inCloud: boolean, aboutYouRow = false) => {
  const drinks = answer === 'drinks';
  const inSettings = drinks || aboutYouRow ? '' : ' You can change it in Settings, under About you.';
  const message = alcoholQuestionMessage(drinks, { inCloud, aboutYouRow }) + inSettings;
  return { title: alcoholQuestionTitle(drinks), message, stillDrinks: stillDrinkLine(true), choices: alcoholChoices(drinks), dismiss: ALCOHOL_DISMISS };
};

export const withAppAlcoholQuestion = <S extends { id: string }>(suggestions: S[], alcoholQuestion: ReturnType<typeof appAlcoholQuestion>) =>
  suggestions.map((s) => (s.id === REDUCE_ALCOHOL_ID ? { ...s, alcoholQuestion } : s));
