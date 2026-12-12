/**
 * US-12 AC33: a browser keeps a module's failed fetch, so the upload bundle asks for its PDF chunk again under a new
 * URL after each failure. The count must advance: two failures, then `?retry=1` and `?retry=2`, then the module.
 */
import { describe, expect, it, vi } from 'vitest';
import { retryingImport } from './retrying-import';

describe('retryingImport (US-12 AC33)', () => {
  it('asks the literal import first, then attempt 1, then attempt 2, and keeps the attempt that loaded', async () => {
    const first = vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    const again = vi.fn((attempt: number) => (attempt < 2 ? Promise.reject(new Error(`retry ${attempt} failed`)) : Promise.resolve({ loaded: attempt })));
    const load = retryingImport(first, again);

    await expect(load()).rejects.toThrow('Failed to fetch dynamically imported module');
    await expect(load()).rejects.toThrow('retry 1 failed');
    await expect(load()).resolves.toEqual({ loaded: 2 });
    await expect(load()).resolves.toEqual({ loaded: 2 });
    expect(first).toHaveBeenCalledOnce();
    expect(again.mock.calls.map(([n]) => n)).toEqual([1, 2]); // the loaded attempt is kept, not asked again (US-12 AC36)
  });

  it('calls while an attempt is out share it: one fetch, one failure counted; the next call after it asks ?retry=1 (US-12 AC36)', async () => {
    const first = vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    const again = vi.fn((attempt: number) => Promise.resolve({ loaded: attempt }));
    const load = retryingImport(first, again);
    const [a, b] = [load(), load()];
    await expect(a).rejects.toThrow('Failed to fetch');
    await expect(b).rejects.toThrow('Failed to fetch');
    expect(first).toHaveBeenCalledOnce();
    await expect(load()).resolves.toEqual({ loaded: 1 });
    await expect(load()).resolves.toEqual({ loaded: 1 });
    expect(again.mock.calls.map(([n]) => n)).toEqual([1]);
  });
});
