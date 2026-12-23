// Keep the first import literal so the build emits the chunk.
// Browsers can cache a failed fetch, so each retry needs a new URL.
export function retryingImport<T>(first: () => Promise<T>, again: (attempt: number) => Promise<T>): () => Promise<T> {
  let failures = 0;
  let attempt: Promise<T> | null = null;
  return () => (attempt ??= (failures ? again(failures) : first()).catch((err: unknown) => {
    failures++;
    attempt = null;
    throw err;
  }));
}

// String-built because Vite would bundle `new URL(…, import.meta.url)`.
export function retryUrl(entryUrl: string, file: string, n: number): string {
  return `${entryUrl.replace(/[^/?#]*([?#].*)?$/, '')}${file}?retry=${n}`;
}
