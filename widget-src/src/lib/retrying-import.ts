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
