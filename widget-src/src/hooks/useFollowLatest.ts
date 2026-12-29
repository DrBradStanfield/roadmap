import { useCallback, useEffect, useReducer, useRef } from 'react';

const NEAR_BOTTOM_PX = 100;
const distanceFromBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;
type Mode = 'following' | 'reading';
const modeAt = (el: HTMLElement): Mode => (distanceFromBottom(el) < NEAR_BOTTOM_PX ? 'following' : 'reading');

// Read the list before a long new message makes it look like the reader scrolled away.
// A reading belongs to the list and the conversation whose messages were on screen.
export function useFollowLatest(
  ref: React.RefObject<HTMLElement | null>,
  conversation: unknown,
  messages: unknown,
  changes: readonly unknown[],
) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const reader = useRef<{ el: HTMLElement | null; conversation: unknown; mode: Mode }>({ el: null, conversation: undefined, mode: 'following' });
  const onScreen = useRef({ messages, conversation });
  if (onScreen.current.messages !== messages) onScreen.current = { messages, conversation };
  const file = useCallback((el: HTMLElement, mode: Mode) => {
    const changed = reader.current.mode !== mode;
    reader.current = { el, conversation: onScreen.current.conversation, mode };
    if (changed) redraw();
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const shown = onScreen.current.conversation;
    const known = reader.current.el === el && reader.current.conversation === shown;
    const mode = known ? reader.current.mode : modeAt(el);
    if (mode === 'following') el.scrollTop = el.scrollHeight;
    file(el, mode === 'following' ? mode : modeAt(el));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `changes` is the caller's dependency list
  }, [ref, messages, file, ...changes]);
  // No deps: reads a newly mounted list before the next message grows it.
  useEffect(() => {
    const el = ref.current;
    if (el && reader.current.el !== el) file(el, modeAt(el));
  });
  const onScroll = useCallback(() => {
    const el = ref.current;
    if (el) file(el, modeAt(el));
  }, [ref, file]);
  return { showScrollBtn: reader.current.mode === 'reading', onScroll };
}
