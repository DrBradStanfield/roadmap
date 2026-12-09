// The words of the "Reduce alcohol intake" card's Dismiss question (US-60 AC3, AC4), one copy for
// both apps. The iPhone app draws what the engine sends from appAlcoholQuestion (US-60 AC7).
import { REDUCE_ALCOHOL_ID } from './suggestions-lifestyle-always';
import type { AlcoholAnswer } from './types';

/** The question: a drinker is asked whether they still drink. */
export const alcoholQuestionTitle = (drinks: boolean) => (drinks ? 'Do you still drink alcohol?' : 'Do you drink alcohol?');

/** The line under the question. It says the answer reaches every device only when the record is
 *  in a cloud (a record kept in this browser alone does not), and names About you only where the
 *  page has its Alcohol row (US-60 AC4, AC6). */
export const alcoholQuestionMessage = (drinks: boolean, { inCloud, aboutYouRow }: { inCloud: boolean; aboutYouRow?: boolean }) => (drinks
  ? 'Tell us if this has changed.'
  : `Your answer is kept in your record${inCloud ? ', so your plan follows it on every device' : ''}.${aboutYouRow ? ' You can change it in About you.' : ''}`);

/** Shown after "I still drink", which saves nothing; it names About you on the same condition. */
export const stillDrinkLine = (aboutYouRow?: boolean) => `This stays on your plan because the advice applies to anyone who drinks.${aboutYouRow ? ' You can change your answer in About you.' : ''}`;

/** The question's words in the phone app, for the answer the record holds (US-60 AC7, lead M10b).
 *  Its unanswered line ends "in Settings, under About you." because on the phone About you sits
 *  inside the Settings sheet, and says every device only when `inCloud`, as the web's does.
 *  The engine sends them on the reduce-alcohol suggestion; the app keeps no copy. */
export const appAlcoholQuestion = (answer: AlcoholAnswer | undefined, inCloud: boolean) => {
  const drinks = answer === 'drinks';
  const message = drinks ? alcoholQuestionMessage(true, { inCloud }) : `${alcoholQuestionMessage(false, { inCloud })} You can change it in Settings, under About you.`;
  return { title: alcoholQuestionTitle(drinks), message, stillDrinks: stillDrinkLine(true) };
};

/** The plan's suggestions with those words on the reduce-alcohol one, as the engine sends them. */
export const withAppAlcoholQuestion = <S extends { id: string }>(suggestions: S[], answer: AlcoholAnswer | undefined, inCloud: boolean) =>
  suggestions.map((s) => (s.id === REDUCE_ALCOHOL_ID ? { ...s, alcoholQuestion: appAlcoholQuestion(answer, inCloud) } : s));
