/**
 * A dynamic import that can be tried again. A browser keeps a module's failed fetch for the rest of the tab, so
 * after each failure the next attempt goes through `again(<failures so far>)`, which asks under a new URL
 * (US-12 AC33). `first` is the literal import, so the build still emits the chunk.
 */
export function retryingImport<T>(first: () => Promise<T>, again: (attempt: number) => Promise<T>): () => Promise<T> {
  let failures = 0;
  return () => (failures ? again(failures) : first()).catch((err: unknown) => {
    failures++;
    throw err;
  });
}

/** The chunk `file` beside the entry at `entryUrl` (any query or hash dropped), under `?retry=n`.
 *  String-built, since Vite would bundle a `new URL(…, import.meta.url)`. */
export function retryUrl(entryUrl: string, file: string, n: number): string {
  return `${entryUrl.replace(/[^/?#]*([?#].*)?$/, '')}${file}?retry=${n}`;
}
