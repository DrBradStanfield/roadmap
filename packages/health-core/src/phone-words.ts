import {
  BLOOD_TEST_WORDS, CHART_WORDS, ENTRY_WORDS, FIGURE_WORDS, MEDICINE_WORDS,
  QUESTION_WORDS, SCREENING_WORDS, SUPPLEMENT_WORDS,
} from './entry-words';

function pick<T, K extends keyof T>(source: T, ...keys: K[]): Pick<T, K> {
  const words = {} as Pick<T, K>;
  for (const key of keys) words[key] = source[key];
  return Object.freeze(words);
}

const welcome = {
  start: 'Get started', numbers: 'Add your numbers', record: 'Keep your record', recorded: 'Recorded',
} as const;

const tour = {
  snapshot: 'Your numbers, grouped by topic. Tap any row for its history and what it means.',
  foundation: 'Each card comes with the reason and the evidence. Tap a card to read it.',
  bloodTests: 'The more data you add, the fuller your record.',
  next: 'Next', done: 'Done', skip: 'Skip tour', spoken: 'Tip {index} of {count}',
} as const;

const chat = {
  chat: 'Chat', history: 'History', menu: 'Menu', newChat: 'New chat',
  ask: 'Ask a question', send: 'Send', stop: 'Stop', thinking: 'Thinking…',
  answering: 'Answering…', sources: 'Sources', retry: 'Try again', latest: 'Jump to latest',
  empty: 'No saved conversations yet.', done: 'Done', close: 'Close',
} as const;

export const liveWords = Object.freeze({
  entry: pick(ENTRY_WORDS, 'save', 'cancel', 'day', 'unit', 'printedUnit', 'now', 'correct'),
  bloodTest: pick(BLOOD_TEST_WORDS, 'addTitle', 'search', 'addName'),
  welcome: pick(welcome, 'start', 'numbers', 'record', 'recorded'),
  tour: pick(tour, 'snapshot', 'foundation', 'bloodTests', 'next', 'done', 'skip', 'spoken'),
  questions: pick(QUESTION_WORDS, 'back', 'progress', 'month', 'year', 'units'),
  history: pick(CHART_WORDS, 'previous', 'today', 'yesterday', 'latest', 'none', 'empty', 'all', 'allTitle', 'changes'),
  screening: pick(SCREENING_WORDS, 'add', 'addTest', 'edit', 'editTest', 'past', 'latest', 'next', 'when', 'done'),
  medicine: pick(MEDICINE_WORDS, 'status', 'medicine', 'dose', 'other', 'notSure', 'record', 'change'),
  supplement: pick(SUPPLEMENT_WORDS, 'dose', 'addTitle', 'search', 'addName', 'featured'),
  guides: pick(FIGURE_WORDS, 'step', 'showStep', 'paused'),
  chat: pick(chat, 'chat', 'history', 'menu', 'newChat', 'ask', 'send', 'stop', 'thinking',
    'answering', 'sources', 'retry', 'latest', 'empty', 'done', 'close'),
});

export type LiveWords = typeof liveWords;
type Constants = typeof import('./__fixtures__/shared-constants.json');
type Chat = typeof import('./__fixtures__/shared-chat.json');

export type BuildWords = {
  readonly erase: Constants['eraseWords'];
  readonly sync: Constants['syncWords'] & Constants['syncProblemWords'];
  readonly phone: Constants['phoneWords'];
  readonly reminders: Constants['reminderWords'];
  readonly uploadConsent: Chat['uploadConsent'];
  readonly chat: Pick<Chat['words'], 'before' | 'education' | 'sharing' | 'agree' | 'withdraw' | 'note' |
    'doctor' | 'unsaved' | 'delete' | 'kept' | 'moved' | 'chatPending'>;
  readonly welcome: Pick<Constants['welcomeWords'], 'education' | 'privacy' | 'never'>;
  readonly questions: Pick<typeof QUESTION_WORDS, 'sexDetail' | 'birthDetail' | 'heightDetail' | 'weightDetail' |
    'weightOccupied' | 'replaceWeight'>;
  readonly entry: Pick<typeof ENTRY_WORDS, 'occupied' | 'pressureOccupied' | 'replace' | 'kept'>;
  readonly screening: Pick<typeof SCREENING_WORDS, 'removeTest' | 'removeTitle' | 'remove'>;
  readonly supplement: Pick<typeof SUPPLEMENT_WORDS, 'stop' | 'stopDetail' | 'stopTitle' | 'stopNow'>;
};

export type ResolvedWords = {
  readonly [G in keyof LiveWords]: { readonly [K in keyof LiveWords[G]]: string };
};

type WithoutBuildWords = {
  [G in keyof BuildWords]?: G extends keyof LiveWords ? LiveWords[G] & Partial<Record<keyof BuildWords[G], never>> : never;
};

export function encodePhoneWords(words: LiveWords & WithoutBuildWords): string {
  if (words !== liveWords) throw new TypeError('Expected the shared phone labels');
  return JSON.stringify(words);
}

function placeholders(text: string) {
  return (text.match(/\{[a-zA-Z]+\}|[{}]/g) ?? []).sort().join('');
}

function resolveGroup(packaged: Readonly<Record<string, string>>, answer: unknown) {
  const fields = answer && typeof answer === 'object' ? answer : {};
  return Object.freeze(Object.fromEntries(Object.entries(packaged).map(([key, original]) => {
    const word: unknown = Object.prototype.hasOwnProperty.call(fields, key) ? Reflect.get(fields, key) : undefined;
    const valid = typeof word === 'string' && word.trim() && placeholders(word) === placeholders(original);
    return [key, valid ? word : original];
  })));
}

export function resolvePhoneWords(packaged: ResolvedWords, answer: unknown): ResolvedWords {
  const fields = answer && typeof answer === 'object' ? answer : {};
  return Object.freeze(Object.fromEntries(Object.entries(packaged).map(([group, words]) =>
    [group, resolveGroup(words, Reflect.get(fields, group))]))) as ResolvedWords;
}
