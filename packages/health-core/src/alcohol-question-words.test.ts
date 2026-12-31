// US-60 AC3, AC4, AC7: one copy of the "Reduce alcohol intake" Dismiss question's words (lead M10).
import { readCode } from '../../../tests/source-code.mjs';
import { describe, expect, it } from 'vitest';
import { alcoholChoices, alcoholQuestionMessage, alcoholQuestionTitle, appAlcoholQuestion, stillDrinkLine } from './alcohol-question-words';

const KEPT = 'Your answer is kept in your record, so your plan follows it on every device.';
const STAYS = 'This stays on your plan because the advice applies to anyone who drinks.';

describe('US-60 AC3, AC4: the alcohol question\'s words', () => {
  it('asks a drinker whether they still drink', () => {
    expect(alcoholQuestionTitle(false)).toBe('Do you drink alcohol?');
    expect(alcoholQuestionTitle(true)).toBe('Do you still drink alcohol?');
  });

  it('says every device only with a cloud, and names About you only where the page has its Alcohol row', () => {
    expect(alcoholQuestionMessage(false, { inCloud: true, aboutYouRow: true })).toBe(`${KEPT} You can change it in About you.`);
    expect(alcoholQuestionMessage(false, { inCloud: true, aboutYouRow: false })).toBe(KEPT);
    expect(alcoholQuestionMessage(false, { inCloud: true })).toBe(KEPT);
    expect(alcoholQuestionMessage(false, { inCloud: false, aboutYouRow: true })).toBe('Your answer is kept in your record. You can change it in About you.');
    expect(alcoholQuestionMessage(false, { inCloud: false })).toBe('Your answer is kept in your record.');
    expect(stillDrinkLine(true)).toBe(`${STAYS} You can change your answer in About you.`);
    expect(stillDrinkLine(false)).toBe(STAYS);
  });

  it('asks a drinker to say if it changed, whatever the storage or the row', () => {
    for (const inCloud of [true, false]) for (const aboutYouRow of [true, false]) {
      expect(alcoholQuestionMessage(true, { inCloud, aboutYouRow })).toBe('Tell us if this has changed.');
    }
  });

  it('US-60 AC7: with a cloud open, the phone app gets the words the iPhone showed before, byte for byte, by answer', () => {
    // Copied from main's ios/HealthRoadmap/Plan/PlanCardView.swift before this change (2026-12-02).
    const stillDrinks = 'This stays on your plan because the advice applies to anyone who drinks. You can change your answer in About you.';
    expect(appAlcoholQuestion(undefined, true)).toEqual({ title: 'Do you drink alcohol?', message: 'Your answer is kept in your record, so your plan follows it on every device. You can change it in Settings, under About you.', stillDrinks, choices: alcoholChoices(false), dismiss: 'Dismiss' });
    expect(appAlcoholQuestion('drinks', true)).toEqual({ title: 'Do you still drink alcohol?', message: 'Tell us if this has changed.', stillDrinks, choices: alcoholChoices(true), dismiss: 'Dismiss' });
  });

  it('US-60 AC7: a record on this phone alone claims no other device; the drinker\'s words do not change', () => {
    const stillDrinks = 'This stays on your plan because the advice applies to anyone who drinks. You can change your answer in About you.';
    expect(appAlcoholQuestion(undefined, false)).toEqual({ title: 'Do you drink alcohol?', message: 'Your answer is kept in your record. You can change it in Settings, under About you.', stillDrinks, choices: alcoholChoices(false), dismiss: 'Dismiss' });
    expect(appAlcoholQuestion('drinks', false)).toEqual(appAlcoholQuestion('drinks', true));
  });

  it('US-83 AC5: an app whose My health opens About you names only About you', () => {
    expect(appAlcoholQuestion(undefined, false, true)).toEqual({ ...appAlcoholQuestion(undefined, false), message: 'Your answer is kept in your record. You can change it in About you.' });
    expect(appAlcoholQuestion(undefined, true, true).message).toBe(`${KEPT} You can change it in About you.`);
    expect(appAlcoholQuestion('drinks', false, true)).toEqual(appAlcoholQuestion('drinks', false));
  });

  it('US-60 AC7: the iPhone app keeps no copy of the words (lead M10b)', () => {
    // Code only: a doc comment may name the question.
    const swift = readCode(new URL('../../../ios/HealthRoadmap/Plan/PlanCardView.swift', import.meta.url));
    for (const words of [alcoholQuestionTitle(true), alcoholQuestionTitle(false), 'Tell us if this has changed', 'Your answer is kept', STAYS]) {
      expect(swift).not.toContain(words);
    }
  });
});
