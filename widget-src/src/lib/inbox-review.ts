import type { InboxPorts } from '@roadmap/health-core/inbox-session';
import type { Original } from '@roadmap/health-core/cloud-inbox';
import type { SaveOutcome } from '@roadmap/health-core/upload-flow';

type EndReview = (answer: 'closed' | 'declined' | { type: 'saved'; outcome: SaveOutcome }) => void;
export const reviewWindow: {
  open?: (...args: [...Parameters<InboxPorts['openReview']>, EndReview]) => boolean;
  finish?: EndReview;
  discard?: () => void;
} = {};

export function originalFile(name: string, original: Original) {
  return new File([new Uint8Array(original.bytes)], name, { type: original.mimeType });
}
