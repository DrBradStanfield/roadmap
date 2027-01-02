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
  bloodTests: 'The more data you add, the fuller your record.',
  next: 'Next', done: 'Done', skip: 'Skip tour', spoken: 'Tip {index} of {count}',
} as const;

const chat = {
  chat: 'Chat', history: 'History', newChat: 'New chat',
  ask: 'Ask a question', send: 'Send', stop: 'Stop', thinking: 'Thinking…',
  answering: 'Answering…', sources: 'Sources', latest: 'Jump to latest',
  empty: 'No saved conversations yet.',
} as const;

/** Labels drawn in many places, keyed by what they are, so a change to one place's own label cannot reach the others. */
const common = Object.freeze({
  done: 'Done', cancel: 'Cancel', save: 'Save', close: 'Close', retry: 'Try again', add: 'Add', edit: 'Edit',
  units: 'Units', notSure: 'Not sure', today: 'Today', yesterday: 'Yesterday',
} as const);

export const liveWords = Object.freeze({
  common,
  entry: pick(ENTRY_WORDS, 'day', 'unit', 'printedUnit', 'now', 'correct'),
  bloodTest: pick(BLOOD_TEST_WORDS, 'addTitle', 'search', 'addName'),
  welcome: pick(welcome, 'start', 'numbers', 'record', 'recorded'),
  tour: pick(tour, 'bloodTests', 'next', 'done', 'skip', 'spoken'),
  questions: pick(QUESTION_WORDS, 'back', 'progress', 'month', 'year'),
  history: pick(CHART_WORDS, 'previous', 'latest', 'none', 'empty', 'all', 'allTitle', 'changes'),
  screening: pick(SCREENING_WORDS, 'addTest', 'editTest', 'past', 'latest', 'next', 'when'),
  medicine: pick(MEDICINE_WORDS, 'status', 'medicine', 'dose', 'other'),
  supplement: pick(SUPPLEMENT_WORDS, 'dose', 'addTitle', 'search', 'addName', 'featured'),
  guides: pick(FIGURE_WORDS, 'step', 'paused'),
  chat: pick(chat, 'chat', 'history', 'newChat', 'ask', 'send', 'stop', 'thinking',
    'answering', 'sources', 'latest', 'empty'),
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

type WithoutBuildWords = {
  [G in keyof BuildWords]?: G extends keyof LiveWords ? LiveWords[G] & Partial<Record<keyof BuildWords[G], never>> : never;
};

export function encodePhoneWords(words: LiveWords & WithoutBuildWords): string {
  if (words !== liveWords) throw new TypeError('Expected the shared phone labels');
  return JSON.stringify(words);
}
