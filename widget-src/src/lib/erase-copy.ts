import { eraseOutcomeWords, type EraseChatStep } from '@roadmap/health-core/erase-outcome';
import { SHOPIFY_SURFACE } from './build-flags';

export const ERASE_TITLE = 'Delete all your data?';
export const ERASE_SUMMARY =
  "This erases your health record and your chats, in this browser and in your connected cloud file. You can't undo it. " +
  (SHOPIFY_SURFACE
    ? 'Some things stay: documents in your own cloud folder, and the questions you asked the chat, which our server keeps.'
    : 'Some things stay: documents in your own cloud folder.');

export const ERASE_STAYS =
  // Erase lists only the rows it can see. The rest survive.
  'A value another device has not saved yet, or saves while the erase runs, is kept and arrives later. ' +
  // A guest erase's higher epoch resets the profile and screenings on later cloud connection.
  'With no cloud connected, the values in this browser are erased. If you later connect a cloud, the same values are erased there too and its profile and screening answers are reset; values this browser never held stay.\n\n' +
  `${SHOPIFY_SURFACE ? 'Eight' : 'Four'} things this cannot reach:\n` +
  '1. Documents you uploaded that are already in your cloud folder. They stay.\n' +
  '2. Candidate files from a connector import (imports/pending-*.json). They stay until your next import.\n' +
  '3. Your cloud storage keeps version history, and GitHub keeps every past commit.\n' +
  '4. Backups made by the command-line tool stay beside the file until that tool next writes it.\n' +
  // Bubble and embed rows copy the first and last three questions. Widget rows drop those copies.
  // Erase never reaches server chat. The purge still copies health questions before blanking them.
  (SHOPIFY_SURFACE
    ? '5. On another device, the blog chat bubble and the chatbot embed keep sending your old record until the widget next loads there.\n' +
      "6. Your chat questions (the widget, the blog chat bubble and the chatbot embed) and the bubble's and embed's replies. " +
      "Our server keeps the text of each, and a chat's title, for up to 30 days after your last message in that chat. " +
      'It also keeps a copy of each health question, with no end date, to improve the chatbot. An automatic step tries to remove names and contact details first. Email us the wording to have a copy deleted. ' +
      'If you were signed in, it also keeps an account row with your name and email address.\n' +
      '7. What you sent through the feedback box. Our server keeps it with your email address, and a copy went to Brad by email.\n' +
      '8. Your email address on the MicroVitamin newsletter list, if you joined it. Unsubscribe from any newsletter.\n'
    : '') +
  '\n' +
  'Reminders you turned on by connecting your cloud are turned off. ' +
  'The row on our server keeps your address for 90 days, so a later ' +
  'enrolment of that address does not send a second welcome email; anyone who enrols the address ' +
  'again restarts the schedule, and each email carries the off link. ' +
  'Cancelling from a Google sign-in deletes that row. ' +
  'If you typed your email for reminders or your PDF plan, they continue until you use the unsubscribe link in one of them.';

export const ERASE_CONFIRM =
  ERASE_TITLE + '\n\n' +
  'Your health record and your chat history are erased, in this browser and in your connected cloud file. ' +
  'This cannot be undone. ' + ERASE_STAYS;

const ERASE_DONE_TAIL =
  '\n\nA value another device had not saved yet, or saved during the erase, is kept and arrives later.' +
  '\n\nStill in your cloud folder: the documents you uploaded, any pending import files, ' +
  'your cloud storage\'s version history, and any command-line backups until that tool next writes the file. ' +
  'Delete those in your cloud storage if you want them gone.' +
  (SHOPIFY_SURFACE
    ? '\n\nOn another device, the blog chat bubble and the chatbot embed send your old record until the widget loads there. ' +
      "Our server keeps your chat questions, and the bubble's and embed's replies, for up to 30 days after your last message in that chat, " +
      'and a copy of each health question, with no end date, to improve the chatbot. ' +
      'It keeps what you sent through the feedback box.'
    : '');

export function eraseDone(chat: EraseChatStep, warning?: string): string {
  const done = eraseOutcomeWords({ record: 'erased', chat }) + ERASE_DONE_TAIL;
  return warning ? `${done}\n\n${warning}` : done;
}

export const ERASE_FAILED = 'Failed to delete data. Please try again.';

export const CHANGE_NOT_SAVED = 'That change was not saved: your data was just deleted, here or on another device.';
// The iPhone's words for the same refusal (`RecordStore.recordChanged`).
export const RECORD_CHANGED = 'Your record changed while this was open, so this was not saved. Close this and enter the value again.';
export const WRITE_REFUSED = CHANGE_NOT_SAVED + ' The page now shows your record as it is.';
