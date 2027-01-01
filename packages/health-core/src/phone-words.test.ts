import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, expectTypeOf, it } from 'vitest';
import { ENTRY_WORDS, QUESTION_WORDS, SCREENING_WORDS, SUPPLEMENT_WORDS } from './entry-words';
import constants from './__fixtures__/shared-constants.json';
import chat from './__fixtures__/shared-chat.json';
import { encodePhoneWords, liveWords, resolvePhoneWords, type BuildWords, type LiveWords } from './phone-words';

it('US-25 AC94 packages the exact door text under 96 KB on both phones', () => {
  const bytes = readFileSync(join(__dirname, '__fixtures__/phone-words.json'));
  expect(bytes.length).toBeLessThan(96_000);
  expect(bytes.equals(Buffer.from(encodePhoneWords(liveWords) + '\n'))).toBe(true);
  expect(resolvePhoneWords(liveWords, liveWords)).toEqual(liveWords);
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
  const { snapshot, foundation, bloodTests, next, done, skip, spoken } = liveWords.tour;
  const lines = [snapshot, foundation, bloodTests];
  expect(constants.tour.tips).toMatchObject(lines.map((line, index) => ({
    line, next: index === 2 ? done : next, skip: index === 2 ? null : skip,
    spoken: spoken.replace('{index}', String(index + 1)).replace('{count}', String(lines.length)),
  })));
});

it('US-25 AC94 keeps protected destinations and sentences out of the live answer', () => {
  expectTypeOf<BuildWords>().not.toMatchTypeOf<LiveWords>();
  expectTypeOf<BuildWords['entry']['kept']>().not.toMatchTypeOf<LiveWords['entry']['save']>();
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
    entry.kept, chat.words.sharing, chat.words.education, chat.words.agree, chat.words.withdraw,
  ]) expect(labels).not.toContain(sentence);
  type Input = Parameters<typeof encodePhoneWords>[0];
  expectTypeOf<LiveWords & { erase: BuildWords['erase'] }>().not.toMatchTypeOf<Input>();
  expectTypeOf<LiveWords & { chat: BuildWords['chat'] }>().not.toMatchTypeOf<Input>();
  expect(resolvePhoneWords(liveWords, {
    erase: constants.eraseWords, sync: constants.syncWords, reminders: constants.reminderWords,
    chat: { agree: 'changed', sharing: 'changed' }, welcome: { education: 'changed' },
    questions: { heightDetail: 'changed' }, entry: { kept: 'changed' },
  })).toEqual(liveWords);
});

it('US-25 AC94 resolves each label against the packaged copy and keeps placeholder names and counts', () => {
  for (const answer of [undefined, null, {}, { entry: null }, { entry: { save: '  ' } }]) {
    expect(resolvePhoneWords(liveWords, answer)).toEqual(liveWords);
  }
  for (const now of [null, 42, '', '  ', '{value}', '{value} {other}', '{value} {unit} {unit}', '{{value}} {unit}']) {
    expect(resolvePhoneWords(liveWords, { entry: { now, save: 'Save changes' } }).entry)
      .toEqual({ ...liveWords.entry, save: 'Save changes' });
  }
  expect(resolvePhoneWords(liveWords, { entry: { now: '{unit} {value}' } }).entry.now).toBe('{unit} {value}');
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
