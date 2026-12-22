import { useCallback, useEffect, useRef, useState } from 'react';

const NEAR_BOTTOM_PX = 100;
const distanceFromBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
const nearBottom = (el: HTMLElement) => distanceFromBottom(el) < NEAR_BOTTOM_PX;

// Read the list before a long new message makes it look like the reader scrolled away.
// A reading belongs to the list and the conversation whose messages were on screen.
export function useFollowLatest(
  ref: React.RefObject<HTMLElement | null>,
  conversation: unknown,
  messages: unknown,
  changes: readonly unknown[],
) {
  const [showScrollBtn, setShowScrollBtn] = useState(false);
  const reader = useRef<{ el: HTMLElement | null; conversation: unknown; atBottom: boolean }>({ el: null, conversation: undefined, atBottom: false });
  const onScreen = useRef({ messages, conversation });
  if (onScreen.current.messages !== messages) onScreen.current = { messages, conversation };
  const file = useCallback((el: HTMLElement, atBottom: boolean) => {
    reader.current = { el, conversation: onScreen.current.conversation, atBottom };
    setShowScrollBtn(distanceFromBottom(el) > NEAR_BOTTOM_PX);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shown = onScreen.current.conversation;
    const known = reader.current.el === el && reader.current.conversation === shown;
    const atBottom = known ? reader.current.atBottom : nearBottom(el);
    if (atBottom) el.scrollTop = el.scrollHeight;
    file(el, atBottom);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `changes` is the caller's dependency list
  }, [ref, messages, file, ...changes]);
  // No deps: reads a newly mounted list before the next message grows it.
  useEffect(() => {
    const el = ref.current;
    if (el && reader.current.el !== el) file(el, nearBottom(el));
  });
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (el) file(el, nearBottom(el));
  }, [ref, file]);
  return { showScrollBtn, onScroll };
}
