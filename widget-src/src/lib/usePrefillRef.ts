import { useEffect, useRef, type MutableRefObject } from 'react';

// A non-null prefill ref signals that the matrix is mounted. HealthTool routes chat edits there.
// Always call the latest closure to avoid stale draft or backfill state.
export function usePrefillRef<T extends (...args: never[]) => unknown>(
  impl: T,
  externalRef: MutableRefObject<T | null> | undefined,
): void {
  const internalRef = useRef(impl);
  internalRef.current = impl;
  useEffect(() => {
    if (!externalRef) return;
    externalRef.current = ((...args: Parameters<T>) => internalRef.current(...args)) as T;
    return () => { if (externalRef) externalRef.current = null; };
  }, [externalRef]);
}
