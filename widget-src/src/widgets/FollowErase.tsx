import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { getEraseIdentity, getShownErase, markEraseShown } from '../lib/roadmap-data';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';

const TreeErase = createContext<string | null>(null);

// Separate React roots share one listener and one erase. Null means no block is subscribed.
const page = { shown: null as string | null, blocks: new Set<() => void>() };

// A live refresh or a save's flush can pick up another writer's erase.
function followPage() {
  const next = getEraseIdentity();
  if (next === page.shown) return;
  page.shown = next;
  page.blocks.forEach((notify) => notify());
}

function subscribe(notify: () => void): () => void {
  if (page.blocks.size === 0) window.addEventListener(REMOTE_CHANGED_EVENT, followPage);
  page.blocks.add(notify);
  followPage(); // an erase heard before this block mounted
  return () => {
    page.blocks.delete(notify);
    if (page.blocks.size > 0) return;
    window.removeEventListener(REMOTE_CHANGED_EVENT, followPage);
    page.shown = null;
  };
}

const shownOnPage = () => page.shown ?? getShownErase();

// Pass the erase this tree was mounted under to saves, never the page's mark.
// The store must refuse a save queued under an old erase.
export function useTreeErase(): string {
  const erase = useContext(TreeErase);
  if (erase === null) throw new Error('useTreeErase outside FollowErase');
  return erase;
}

export function FollowErase({ children }: { children: ReactNode }) {
  const shown = useSyncExternalStore(subscribe, shownOnPage);
  // Only FollowErase moves the widgets page's mark, after the new tree commits.
  useLayoutEffect(() => { markEraseShown(shown); }, [shown]);
  // Remount so nothing typed under the old erase stays on screen.
  return <TreeErase.Provider key={shown} value={shown}>{children}</TreeErase.Provider>;
}
