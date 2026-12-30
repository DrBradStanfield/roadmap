/** Use the same wording on web and iPhone. Chat can be erased before the record erase fails, so describe each outcome independently (US-11 AC5). */

/** The chat step, once it ran: deleted; not reached; reached in the cloud and not read; or, on this
 *  device, a file that could not be opened (a newer schema, unreadable bytes), so nothing in it was erased. */
export type EraseChatStep = 'erased' | 'unreached' | 'unread' | 'unopened';

export type AppleHealthEraseOutcome = Exclude<EraseChatStep, 'unopened'>;

export const APPLE_HEALTH_WARNING: Record<AppleHealthEraseOutcome, string> = {
  erased: '',
  unreached: 'Any Apple Health data saved in your cloud folder may not have been deleted. Delete all your data again to finish.',
  unread: 'Any Apple Health data in your cloud folder could not be read, so it is still there, in apple-health.json. You can delete that file yourself.',
};

export type EraseOutcome =
  | { record: 'erased'; chat: EraseChatStep }
  /** The erase landed nowhere, after the chat step: the record is as it was. `chat` is null
   *  on the iPhone when it could not write its own chat file, so nothing is said of it. */
  | { record: 'not-saved'; chat: EraseChatStep | null }
  /** The record erase stopped with words of its own; `chat` is null when it stopped before the chat step ran. */
  | { record: 'failed'; reason: string; chat: EraseChatStep | null };

const CHAT_UNREAD = 'Your chat history could not be read, so any chats you saved are still in your cloud folder, in chat-history.json.';

const CHAT_AFTER_ERASE: Record<EraseChatStep, string> = {
  erased: 'Your health record and chat history are deleted.',
  unreached: 'Your health record is deleted. Your chat history could not be reached, so it may still be in your cloud folder. Delete all your data again to finish.',
  // The stored file still holds its conversations, and the failure may last (a newer schema, an
  // unreadable file): say where it still is (US-11 AC2c).
  unread: `Your health record is deleted. ${CHAT_UNREAD}`,
  // On this device a record erase that stands removes the chat file itself, opened or not (US-11 AC3).
  unopened: 'Your health record and chat history are deleted.',
};

const CHAT_AFTER_FAILURE: Record<EraseChatStep, string> = {
  erased: 'Your chat history was deleted.',
  unreached: 'Your chat history could not be reached just now.',
  unread: CHAT_UNREAD,
  unopened: 'Your chat history could not be read, so it was not deleted.',
};

export function eraseOutcomeWords(outcome: EraseOutcome): string {
  switch (outcome.record) {
    case 'erased':
      return CHAT_AFTER_ERASE[outcome.chat];
    case 'not-saved':
      return `Your health record was not deleted: the erase could not be saved.${outcome.chat ? ` ${CHAT_AFTER_FAILURE[outcome.chat]}` : ''} Try again.`;
    case 'failed':
      return outcome.chat ? `${outcome.reason} ${CHAT_AFTER_FAILURE[outcome.chat]}` : outcome.reason;
  }
}
