import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, expectTypeOf, it } from 'vitest';
import { CHART_WORDS, ENTRY_WORDS, MEDICINE_WORDS, PAGE_WORDS, QUESTION_WORDS, SCREENING_WORDS, SUPPLEMENT_WORDS } from './entry-words';
import constants from './__fixtures__/shared-constants.json';
import chat from './__fixtures__/shared-chat.json';
import { encodePhoneWords, liveWords, type BuildWords, type LiveWords } from './phone-words';

it('US-25 AC94 packages the exact door text under 96 KB on both phones', () => {
  const bytes = readFileSync(join(__dirname, '__fixtures__/phone-words.json'));
  expect(bytes.length).toBeLessThan(96_000);
  expect(bytes.equals(Buffer.from(encodePhoneWords(liveWords) + '\n'))).toBe(true);
});

it('US-25 AC94 holds no label that no screen reads', () => {
  const app = join(__dirname, '../../../ios/HealthRoadmap');
  const swift = readdirSync(app, { recursive: true, encoding: 'utf8' })
    .filter(file => file.endsWith('.swift') && !file.includes('Generated'))
    .map(file => readFileSync(join(app, file), 'utf8')).join('\n');
  const unread = Object.entries(liveWords).flatMap(([group, words]) => Object.keys(words).map(key => `${group}.${key}`))
    .filter(label => !new RegExp(`[wW]ords\\.${label.replace('.', '\\.')}\\b`).test(swift));
  expect(unread).toEqual([]);
});

it('US-25 AC94 holds the native labels to the tables the phones already package', () => {
  expect(constants.welcomeWords).toMatchObject(liveWords.welcome);
  expect(chat.words).toMatchObject(liveWords.chat);
  const { bloodTests, next, done, skip, spoken } = liveWords.tour;
  constants.tour.tips.forEach((tip, index, tips) => {
    const last = index === tips.length - 1;
    expect(tip).toMatchObject({
      next: last ? done : next, skip: last ? null : skip,
      spoken: spoken.replace('{index}', String(index + 1)).replace('{count}', String(tips.length)),
    });
    if (last) expect(tip.line).toBe(bloodTests);
  });
});

it('US-25 AC94 gives every common label the word the tables hold, which Android still draws', () => {
  expect(liveWords.common).toEqual({
    save: ENTRY_WORDS.save, cancel: ENTRY_WORDS.cancel, units: QUESTION_WORDS.units, notSure: MEDICINE_WORDS.notSure,
    add: SCREENING_WORDS.add, edit: SCREENING_WORDS.edit, done: SCREENING_WORDS.done,
    today: CHART_WORDS.today, yesterday: CHART_WORDS.yesterday, close: chat.words.close, retry: chat.words.retry,
  });
  expect(liveWords.common).toMatchObject({ done: chat.words.done, retry: PAGE_WORDS.retry });
});

it('US-25 AC94 keeps protected destinations and sentences out of the live answer', () => {
  expectTypeOf<BuildWords>().not.toMatchTypeOf<LiveWords>();
  expectTypeOf<BuildWords['entry']['kept']>().not.toMatchTypeOf<LiveWords['common']['save']>();
  expectTypeOf<keyof LiveWords['chat']>().extract<keyof BuildWords['chat']>().toBeNever();
  const protectedWords: BuildWords = {
    erase: constants.eraseWords, sync: { ...constants.syncWords, ...constants.syncProblemWords },
    phone: constants.phoneWords, reminders: constants.reminderWords, uploadConsent: chat.uploadConsent,
    chat: chat.words, welcome: constants.welcomeWords, questions: QUESTION_WORDS, entry: ENTRY_WORDS,
    screening: SCREENING_WORDS, supplement: SUPPLEMENT_WORDS,
  };
  const answer = JSON.parse(encodePhoneWords(liveWords));
  const labels = Object.values(liveWords).flatMap(group => Object.values(group));
  for (const key of ['erase', 'sync', 'phone', 'reminders', 'uploadConsent']) {
    expect(answer).not.toHaveProperty(key);
  }
  const { erase, sync, phone, reminders, uploadConsent, welcome, questions, entry } = protectedWords;
  for (const sentence of [
    ...Object.values(erase), ...Object.values(sync), ...Object.values(phone), reminders.detail, reminders.settings,
    ...uploadConsent.paragraphs, uploadConsent.agree, welcome.education, welcome.never, questions.heightDetail,
    entry.kept, ...constants.tour.tips.slice(0, 2).map(tip => tip.line), chat.words.sharing, chat.words.education, chat.words.agree, chat.words.withdraw,
  ]) expect(labels).not.toContain(sentence);
  type Input = Parameters<typeof encodePhoneWords>[0];
  expectTypeOf<LiveWords & { erase: BuildWords['erase'] }>().not.toMatchTypeOf<Input>();
  expectTypeOf<LiveWords & { chat: BuildWords['chat'] }>().not.toMatchTypeOf<Input>();
});

it('US-25 AC94 pins the placeholders supplied by the phones', () => {
  const tokens = Object.entries(liveWords).flatMap(([group, words]) =>
    Object.entries(words).flatMap(([key, word]) => {
      const names = word.match(/\{[^}]*\}/g);
      return names ? [[group + '.' + key, names.sort()]] : [];
    }));
  expect(Object.fromEntries(tokens)).toEqual({
    'entry.now': ['{unit}', '{value}'], 'entry.correct': ['{day}'], 'bloodTest.addName': ['{name}'],
    'tour.spoken': ['{count}', '{index}'], 'questions.progress': ['{count}', '{index}'],
    'history.previous': ['{value}'], 'supplement.addName': ['{name}'], 'guides.step': ['{number}'],
  });
});
