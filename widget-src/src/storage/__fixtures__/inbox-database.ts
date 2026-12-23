import { vi } from 'vitest';

export const reads = vi.fn();
export function database() {
  let value: unknown;
  const store = {
    put(next: unknown) { value = structuredClone(next); },
    delete() { value = undefined; },
    get() { return { result: value, onsuccess: () => {} }; },
  };
  return { open() {
    const req = { onsuccess: () => {}, result: { close() {}, transaction() {
      const read = store.get();
      const tx = { objectStore: () => ({ ...store,
        get: () => { reads(); return read; },
        count: () => { read.result = value == null ? 0 : 1; return read; } }), oncomplete: () => {} };
      queueMicrotask(() => { read.onsuccess(); tx.oncomplete(); });
      return tx;
    } } };
    queueMicrotask(() => req.onsuccess());
    return req;
  } };
}
