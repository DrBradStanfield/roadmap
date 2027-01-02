import { eraseOutcomeWords } from './erase-outcome';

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
