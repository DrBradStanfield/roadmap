import { CHART_RANGES } from './chart-days';
import { eraseOutcomeWords } from './erase-outcome';

export const ENTRY_WORDS = {
  save: 'Save', cancel: 'Cancel', day: 'Day', unit: 'Unit', printedUnit: 'Unit, as the lab printed it',
  now: 'Now {value} {unit}', correct: 'Correct {day}', placeholder: '0',
  pressure: 'Blood pressure', systolic: 'Systolic', diastolic: 'Diastolic', pressureUnit: 'mmHg',
  occupied: 'This day already has a value', pressureOccupied: 'This day already has a blood pressure',
  replace: 'Replace it', kept: 'The old value stays in your record, kept as a mistake.',
};

export const QUESTION_WORDS = {
  back: 'Back', continue: 'Continue', progress: 'Question {index} of {count}',
  sex: 'Sex', female: 'Female', male: 'Male', sexTitle: 'What is your sex?',
  sexDetail: 'Screening and your protein amount depend on it.',
  birth: 'Birth month and year', month: 'Month', year: 'Year', birthTitle: 'When were you born?',
  birthDetail: "Your age decides which checks you're due for, like bowel and breast cancer screening and bone density (DEXA) scans. We never ask for the day.",
  height: 'Height', heightTitle: 'How tall are you?', heightDetail: 'Height sets your healthy weight range.',
  weight: 'Weight', weightTitle: 'What do you weigh?', weightDetail: 'Weight gives your BMI.',
  units: 'Units', cm: 'cm', ftIn: 'ft in', kg: 'kg', lb: 'lb', ft: 'ft', inch: 'in',
  feet: 'Feet', inches: 'Inches', centimetres: 'Height in centimetres', pounds: 'Weight in pounds', kilograms: 'Weight in kilograms',
  weightOccupied: 'Today already has a weight',
  replaceWeight: "Replace today's weight with this one? The old value stays in your history, marked as replaced.",
};

export const SUPPLEMENT_WORDS = {
  dose: 'Dose', stop: 'Stop taking {name}', stopDetail: 'It stays in your record as stopped, and you can take it again.',
  stopTitle: 'Stop taking {name}?', stopNow: 'Stop taking',
  addTitle: 'Add a supplement', search: 'Search or type a name', addName: 'Add \u201C{name}\u201D', featured: 'Featured',
};

export const BLOOD_TEST_WORDS = {
  addTitle: 'Add blood test', search: 'Type a blood test name', addName: 'Add \u201C{name}\u201D as a new test',
};

export const MEDICINE_WORDS = {
  status: 'Status', medicine: 'Medicine', dose: 'Dose', other: 'Other', notSure: 'Not sure',
  // An order, not the iPhone's "Records": TalkBack says "Double tap to" first.
  record: 'Record this medicine', change: 'Change this medicine',
  statuses: { notTaking: 'Not taking', taking: 'Taking', notTolerated: 'Not tolerated' },
};

/** A value's card on My health and its chart. `ranges` are said, by the letters on the picker. */
export const CHART_WORDS = {
  previous: 'previous {value}', today: 'Today', yesterday: 'Yesterday',
  latest: 'Latest', none: 'None', empty: 'No values to draw yet.', all: 'Show All Data', allTitle: 'All Recorded Data', changes: 'Recorded medication changes',
  ranges: Object.fromEntries(CHART_RANGES.map(({ range, spoken }) => [range, spoken])),
};

/** A library drawing and its steps. `showStep` is an order, not the iPhone's "Shows": TalkBack says "Double tap to" first. */
export const FIGURE_WORDS = { step: 'Step {number}', showStep: 'Show this step in the illustration', paused: 'Paused' };

export const SCREENING_WORDS = {
  add: 'Add', addTest: 'Add a test', edit: 'Edit', editTest: 'Edit test', past: 'Past tests', latest: 'Latest test',
  next: 'Next', when: 'When was the test?', clearDate: 'Clear this date',
  removeTest: 'Remove this test', removeTitle: 'Remove this test?', remove: 'Remove', done: 'Done',
};

/** The uploaded documents at the foot of My health. */
export const DOCUMENT_WORDS = { scans: 'Scan results', others: 'Documents', noDate: 'Date unknown' };

/** Android alone says these: where the record is kept, `SyncStatusText.swift`'s words with "phone" for "iPhone", and what a save that reached the file but not surely the disk says. */
export const PHONE_WORDS = {
  place: 'On this phone only',
  placeDetail: 'Saved only on this phone and left out of its backups.',
  notConfirmed: 'This phone could not confirm that this was saved. Check it before you try again.',
};

export const REMINDER_WORDS = {
  title: 'Reminders',
  unused: 'Android may switch reminders off if you don’t open this app for a few months. You can turn this off in Settings.',
  openSettings: 'Open Settings',
  toggle: 'Remind me when something is due',
  settings: 'Notifications are off in Android Settings. Turn them on',
  detail: 'Worked out on this phone from your record, with nothing sent anywhere. The lock screen says only that a check-up is due, never which one.',
  sender: 'Dr Brad',
  body: 'A check-up is due. Open the app to see which.',
};

/** "Delete all my data" on Android covers the record and reminders on this phone. */
export const ERASE_WORDS = {
  title: 'Delete all my data',
  detail: 'This deletes your health record and reminders on this phone.',
  confirmTitle: 'Delete everything?',
  confirmDetail: 'This cannot be undone.',
  confirm: 'Delete everything',
  damaged: "This app can't read your record. Deleting it from this phone can't be undone.",
  deleted: 'Your health record and reminders are deleted.',
  notConfirmed: 'Your record looks empty, but the app could not confirm the deletion. Try again.',
  notRead: 'Your record on this phone could not be read, so nothing was deleted. Deleting the app removes everything it keeps on this phone.',
  notSaved: eraseOutcomeWords({ record: 'not-saved', chat: null }),
};

export const PAGE_WORDS = {
  move: 'Move',
  moveHint: ' Tap a date to move the whole blood test to another day.',
  moveFailed: 'Could not save. Check your connection and try again.',
  exportTitle: 'Export my record',
  exportFailed: 'Your record could not be exported.',
  fileName: 'health-roadmap.json',
  warning: 'Export shares {file}, the same file the website keeps. Anyone you give it to can read your health record.',
  retry: 'Try again',
  failed: 'Your {label} values could not be read.',
  held: ' They are still in your record.',
  lab: 'Lab eGFR results',
  unavailable: 'The library could not be opened',
} as const;

export const ORIGINAL_WORDS = {
  open: 'View original file',
  offline: 'Your cloud storage could not be reached. Check your connection, then try again.',
  signIn: 'Your cloud storage needs you to sign in again. Sign in from Sync, then try again.',
  opening: 'Your record is still opening from your cloud storage. Try again in a moment.',
  missing: "This document's original is no longer in your cloud storage.",
  changed: 'The original file has changed.',
  absent: 'The original file could not be found on this phone.',
  noViewer: 'No app on this phone can open this type of file.',
  failed: 'Could not open the original file. Try again.',
};
