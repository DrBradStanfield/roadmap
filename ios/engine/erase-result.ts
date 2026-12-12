import type { EraseChatStep, EraseOutcome } from '../../packages/health-core/src/erase-outcome';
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
  return JSON.stringify({
    ...result, cloudChatErased: cloudChat === 'erased',
    cloudChatProblem: cloudChat === 'unread' ? 'unreadable' : cloudChat === 'unreached' ? 'unreachable' : null,
    chatHistory, erased, view: view === null ? null : JSON.parse(view), outcome,
  });
}
