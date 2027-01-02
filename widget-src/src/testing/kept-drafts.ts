import { draftKeys } from '../lib/storage';

/** What this browser keeps for a grid, whichever page wrote it: null for nothing. Fails when two pages each keep some. */
export function keptDraft(grid: string): string | null {
  const keys = draftKeys(grid);
  if (keys.length > 1) throw new Error(`${keys.length} pages keep a draft of ${grid}`);
  return keys.length ? localStorage[keys[0]] as string : null;
}
