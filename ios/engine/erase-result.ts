import { eraseOutcomeWords, type EraseChatStep } from '../../packages/health-core/src/erase-outcome';
import type { EraseResult } from '../../packages/health-core/src/record-session';

export type CloudChatStep = Exclude<EraseChatStep, 'unopened'> | null;

// US-25 AC16h. Swift also checks its own phone read and write.
// A record waiting to send and a refused phone write have their own native words.
export function eraseResult(
  result: EraseResult & { chatErased: boolean },
  cloudChat: CloudChatStep,
  chatHistory: string | null,
  view: string | null,
  phoneChatWritten: boolean,
  cancel: string[] = [],
): string {
  const erased = view !== null;
  // An erase that did not land says the shared words (US-11 AC19, lead S58a). Their chat step is the
  // phone's, for the words only: named only when keepChat was asked and the phone wrote its erased chat
  // file; no chat text, a file the engine could not read, or a refused write is not named. The phone
  // adds the website's.
  const chat: EraseChatStep | null = phoneChatWritten ? 'erased' : null;
  const words = result.success || erased ? undefined
    : result.reason === 'not-saved' ? eraseOutcomeWords({ record: 'not-saved', chat })
    : eraseOutcomeWords({ record: 'failed', reason: result.error ?? '', chat });
  return JSON.stringify({
    ...result, cloudChatErased: cloudChat === 'erased',
    cloudChatProblem: cloudChat === 'unread' ? 'unreadable' : cloudChat === 'unreached' ? 'unreachable' : null,
    chatHistory, erased, view: view === null ? null : JSON.parse(view), words,
    // US-25 AC16c: the email reminders' tokens to stop, only when the erase stands; absent when none.
    ...(cancel.length > 0 ? { cancel } : {}),
  });
}
