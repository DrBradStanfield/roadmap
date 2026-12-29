import { eraseOutcomeWords, type EraseChatStep } from '../../packages/health-core/src/erase-outcome';
import type { EraseResult } from '../../packages/health-core/src/record-session';

export type CloudChatStep = Exclude<EraseChatStep, 'unopened'> | null;

// Swift also checks its own phone read and write.
// A record waiting to send and a refused phone write have their own native words.
export function eraseResult(
  result: EraseResult & { chatErased: boolean },
  cloudChat: CloudChatStep,
  chatHistory: string | null,
  view: string | null,
  phoneChatWritten: boolean,
  cancel: string[] = [],
  refused = false,
): string {
  const erased = view !== null;
  // Name the phone's erased chat only if keepChat was requested and the erased file was written.
  // Omit unreadable or absent chat and refused writes. The phone adds the website's result.
  const chat: EraseChatStep | null = phoneChatWritten ? 'erased' : null;
  const words = result.success || erased ? undefined
    : result.reason === 'not-saved' ? eraseOutcomeWords({ record: 'not-saved', chat })
    : eraseOutcomeWords({ record: 'failed', reason: result.error ?? '', chat });
  return JSON.stringify({
    ...result, cloudChatErased: cloudChat === 'erased',
    cloudChatProblem: cloudChat === 'unread' ? 'unreadable' : cloudChat === 'unreached' ? 'unreachable' : null,
    chatHistory, erased, view: view === null ? null : JSON.parse(view), words,
    // Pass email reminder tokens to stop only when the erase stands.
    ...(cancel.length > 0 ? { cancel } : {}),
    ...(refused ? { refused } : {}),
  });
}
