/**
 * A widget follows a newer erase by starting over (US-75 AC8). Another writer's erase reaches the widgets page
 * only by a re-read (the live refresh, or the flush inside a save), announced as REMOTE_CHANGED_EVENT. Then the
 * tree under FollowErase remounts, keyed by the erase it shows, so nothing typed under the old erase stays on
 * screen, and the store's mark moves once the new tree is committed, as the full app's useErase moves it (US-16 AC2d).
 *
 * Each block is its own React root, yet the page follows once (US-75 AC9): one listener however many blocks, and
 * one erase they all show, so when one block follows, every block starts over with it. A tree's saves still take
 * the erase it was mounted under (useTreeErase), never the page's mark: a save queued under the old erase writes
 * nothing, as the store refuses it.
 */
import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { getEraseIdentity, getShownErase, markEraseShown } from '../lib/roadmap-data';
import { REMOTE_CHANGED_EVENT } from '../storage/roadmap-store';

const TreeErase = createContext<string | null>(null);

/** The page's one follow: the erase every block shows (null while no block is mounted), and the blocks to tell. */
const page = { shown: null as string | null, blocks: new Set<() => void>() };

// On the widgets page only FollowErase moves the store's mark; nothing else there calls markEraseShown.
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

/** The erase this tree was mounted under; it never changes for the tree's life. Only under FollowErase. */
export function useTreeErase(): string {
  const erase = useContext(TreeErase);
  if (erase === null) throw new Error('useTreeErase outside FollowErase');
  return erase;
}

export function FollowErase({ children }: { children: ReactNode }) {
  const shown = useSyncExternalStore(subscribe, shownOnPage);
  useLayoutEffect(() => { markEraseShown(shown); }, [shown]);
  return <TreeErase.Provider key={shown} value={shown}>{children}</TreeErase.Provider>;
}
