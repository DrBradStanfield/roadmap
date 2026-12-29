import { mayHaveLanded } from '@roadmap/health-core/write-refusal';
import * as Sentry from '@sentry/react';
import type { SaveChange } from '@roadmap/health-core/chat-save';
import { hasChatHistoryLayer, type askChatHistory } from './chat-history-access';
import { chatAskedUnder, recordEraseIn } from './chat-erase';
import { recordFailure } from './error-diagnostics';
import type { ChatHistoryStore } from '../storage/chat-history-store';
import type { ReplyMark, SendMessageResult } from './chat-api';

type Exchange = Omit<Parameters<ChatHistoryStore['recordExchange']>[0], 'askedMarks' | 'askedUnder' | 'assistantMessageId'> & {
  // Use the same reply ID as on screen.
  assistantMessageId: string;
};

// Capture erase marks when asking. Skip the save if an erase began since.
// Never rejects. Apply all returned changes, even for other replies.
export function saveExchange(opened: ReturnType<typeof askChatHistory>, asked: string, exchange: Exchange): Promise<SaveChange[]> {
  let held = (): SaveChange[] => [];
  return opened
    .then(async ({ store, askedMarks }): Promise<SaveChange[]> => {
      if (chatAskedUnder() !== asked) return [];
      // With history enabled, a reply lost because no file opened must be reported.
      if (!store) return hasChatHistoryLayer() ? [{ id: exchange.assistantMessageId, state: 'lost' }] : [];
      // A failed or closed save must still return the session's held changes.
      held = () => store.heldChanges();
      const said = await store.recordExchange({ ...exchange, askedMarks, askedUnder: recordEraseIn(asked) });
      return said === 'closed' ? store.heldChanges() : said;
    })
    .catch((error: unknown) => {
      Sentry.captureException(recordFailure(error, 'Chat-history save failed'), { tags: { area: 'chat-history', op: 'save' } });
      const changes = held();
      if (!error || typeof error !== 'object' || !mayHaveLanded(error)) return changes;
      // This write carried the replies held before its own. A later reply has its own write.
      const own = changes.findIndex(change => change.id === exchange.assistantMessageId);
      return changes.map((change, i) => i <= own && change.state === 'held' ? { ...change, state: 'unknown' as const } : change);
    });
}

// A failed mark must still let the reply save unmarked.
export function askReplyMark(markReply: ReplyMark, result: SendMessageResult): 'left' | undefined {
  try {
    return markReply(result);
  } catch (error) {
    Sentry.captureException(recordFailure(error, 'Chat reply mark failed'), { tags: { area: 'chat-history', op: 'mark' } });
    return undefined;
  }
}
