import { eraseOutcomeWords, type EraseChatStep, type EraseOutcome } from '../../packages/health-core/src/erase-outcome';
import type { EraseResult } from '../../packages/health-core/src/record-session';

export type CloudChatStep = Exclude<EraseChatStep, 'unopened'> | null;

// US-25 AC16h. Swift also checks its own phone read and write.
// A record waiting to send and a refused phone write have their own native words.
type Outcome = {
  record: EraseOutcome['record'] | 'pending';
  chat: 'erased' | 'unopened' | 'write-failed' | null;
  cloudChat: CloudChatStep;
};

export function eraseResult(
  result: EraseResult & { chatErased: boolean },
  cloudChat: CloudChatStep,
  chatHistory: string | null,
  view: string | null,
): string {
  const erased = view !== null;
  const outcome: Outcome = {
    record: result.success ? 'erased' : erased ? 'pending' : result.reason === 'not-saved' ? 'not-saved' : 'failed',
    chat: !cloudChat ? null : result.chatErased ? 'erased' : chatHistory === null ? 'unopened' : 'write-failed',
    cloudChat,
  };
  // An erase that did not land says the shared words (US-11 AC13, lead S58a), its chat step the
  // phone's own: a chat file the phone could not write is not named. The phone adds the website's.
  const chat = outcome.chat === 'erased' || outcome.chat === 'unopened' ? outcome.chat : null;
  const words = outcome.record === 'not-saved' ? eraseOutcomeWords({ record: 'not-saved', chat })
    : outcome.record === 'failed' ? eraseOutcomeWords({ record: 'failed', reason: result.error ?? '', chat }) : undefined;
  return JSON.stringify({
    ...result, cloudChatErased: cloudChat === 'erased',
    cloudChatProblem: cloudChat === 'unread' ? 'unreadable' : cloudChat === 'unreached' ? 'unreachable' : null,
    chatHistory, erased, view: view === null ? null : JSON.parse(view), outcome, words,
  });
}
