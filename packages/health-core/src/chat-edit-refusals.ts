// One unreadable entry refuses its whole part. The other part still applies.
import type { ProposedEdit } from './chat-edits';

export const CHAT_VALUES_UNREADABLE = 'The chat\'s suggested values could not be read, so none of them were saved.';
export const CHAT_MEDS_UNREADABLE = 'The chat\'s medication change could not be read, so it was not saved.';

export type ChatEditPart = 'medications' | 'review';
export interface ChatEditRefusal { part: ChatEditPart; words: string }
// Invalid entry kinds, or 'list' for an unreadable list.
type Invalid = ReadonlyArray<string>;

const PART_OF: Record<string, ChatEditPart | undefined> = { medication: 'medications', field: 'review', profile: 'review' };

export function partRefusal(invalid: Invalid, part: ChatEditPart): string | null {
  if (!invalid.some((k) => k === 'list' || PART_OF[k] === part)) return null;
  return part === 'medications' ? CHAT_MEDS_UNREADABLE : CHAT_VALUES_UNREADABLE;
}

// An unreadable list refuses both parts. The iPhone shows it once as the review's refusal.
export function refuseUnreadableEdits(read: { edits: ProposedEdit[]; invalid: Invalid }): { edits: ProposedEdit[]; refusals: ChatEditRefusal[] } {
  const refused = (['medications', 'review'] as const).filter((part) => partRefusal(read.invalid, part) !== null);
  const refusals = refused
    .filter((part) => !(part === 'medications' && read.invalid.includes('list')))
    .map((part) => ({ part, words: partRefusal(read.invalid, part)! }));
  return { edits: read.edits.filter((e) => !refused.some((part) => part === PART_OF[e.kind])), refusals };
}

export function chatRefusalLines(refusals: readonly ChatEditRefusal[]) {
  const line = (part: ChatEditPart) => refusals.find(r => r.part === part)?.words ?? null;
  return { medications: line('medications'), review: line('review') };
}
