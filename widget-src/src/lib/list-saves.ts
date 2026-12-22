import { getShownErase, stillShown } from './roadmap-data';

export type ListSaves = Map<string, { timer: ReturnType<typeof setTimeout>; fire: () => void; erase: string }>;

// Debounce rapid changes per key to avoid racing saves.
// Carry the erase shown when the change was made, not when the timer fires.
export function debounceSave(timers: ListSaves, key: string, save: (erase: string) => void, erase = getShownErase()): void {
  clearTimeout(timers.get(key)?.timer);
  const fire = () => {
    timers.delete(key);
    save(erase);
  };
  timers.set(key, { timer: setTimeout(fire, 300), fire, erase });
}

export function cancelListSave(timers: ListSaves, key: string): void {
  clearTimeout(timers.get(key)?.timer);
  timers.delete(key);
}

export function dropListSaves(all: ListSaves[]): void {
  for (const timers of all) {
    for (const { timer } of timers.values()) clearTimeout(timer);
    timers.clear();
  }
}

// Flush before the page goes away or a re-read replaces the lists.
// A save from an erase no longer shown would be refused. Leave it for its timer or dropListSaves.
export function flushShown(all: ListSaves[]): void {
  for (const timers of all) {
    for (const { timer, fire, erase } of [...timers.values()]) {
      if (!stillShown(erase)) continue;
      clearTimeout(timer);
      fire();
    }
  }
}
