/**
 * The one save of a chat exchange to the chat-history file, shared by both
 * transports (chat-api.ts, byok-chat.ts). History never blocks or fails the
 * chat: the answer shows first, and this settles later with what the save said
 * of each reply (US-15 AC86, AC89), for the chat to draw.
 */
import * as Sentry from '@sentry/react';
import type { SaveChange } from '@roadmap/health-core/chat-save';
import { hasChatHistoryLayer, type askChatHistory } from './chat-history-access';
import { chatAskedUnder, recordEraseIn } from './chat-erase';
import { recordFailure } from './error-diagnostics';
import type { ChatHistoryStore } from '../storage/chat-history-store';

type Exchange = Omit<Parameters<ChatHistoryStore['recordExchange']>[0], 'askedMarks' | 'askedUnder' | 'assistantMessageId'> & {
  /** The reply's one id, the screen's too. */
  assistantMessageId: string;
};

/**
 * Saves the exchange under the erase marks taken as its question was asked,
 * unless an erase began since (US-11 AC2h): then, with no history layer, or on
 * a page that may not write (`closed`), nothing is its own to say. Resolves
 * every change the session's answer carries, other replies' included; after a
 * failed save (reported as before, US-15 AC47) or `closed`, the session's held
 * changes; with no file opened, its own reply lost. Never rejects.
 */
export function saveExchange(opened: ReturnType<typeof askChatHistory>, asked: string, exchange: Exchange): Promise<SaveChange[]> {
  let held = (): SaveChange[] => [];
  return opened
    .then(async ({ store, askedMarks }): Promise<SaveChange[]> => {
      if (chatAskedUnder() !== asked) return [];
      if (!store) return hasChatHistoryLayer() ? [{ id: exchange.assistantMessageId, state: 'lost' }] : [];
      held = () => store.heldChanges();
      const said = await store.recordExchange({ ...exchange, askedMarks, askedUnder: recordEraseIn(asked) });
      return said === 'closed' ? store.heldChanges() : said;
    })
    .catch((error: unknown) => {
      // A turn missing from the history file is reported, not only dropped (US-15 AC47).
      Sentry.captureException(recordFailure(error, 'Chat-history save failed'), { tags: { area: 'chat-history', op: 'save' } });
      return held();
    });
}
