// @vitest-environment jsdom
/**
 * US-74 review C10, C9: the widgets' entry over the real shared boot(). A
 * widget whose record cannot open says so in its own block, never in the full
 * app's root on the same page; and the entry waits for the page's markup.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { StorageError } from '@roadmap/health-core/adapter';
import { LocalStorageAdapter } from '../src/storage/local-storage-adapter';

vi.mock('./resolve-backend', () => ({ resolveBackend: vi.fn(async () => ({ resolved: { adapter: new LocalStorageAdapter(), backend: 'local' } })) }));
vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn() }, initSentry: vi.fn() }));
vi.mock('../src/lib/roadmap-data', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/lib/roadmap-data')>(),
  initRoadmapStore: vi.fn(async () => { throw new StorageError('The saved record could not be read', 'local', undefined, undefined, undefined, 'no-answer'); }),
}));

// The full app's failure panel, which renders into #health-tool-root: the widgets must never call it.
const fullAppPanel = vi.hoisted(() => vi.fn((error: unknown) => { throw error; }));
vi.mock('./load-failure', async (importOriginal) => ({
  ...await importOriginal<typeof import('./load-failure')>(),
  showLoadFailure: fullAppPanel,
}));

import { startWidgets, whenReady } from './widgets';

afterEach(() => {
  document.body.innerHTML = '';
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for('health-widgets.started')];
});

describe('single-topic widget entry over the real boot (US-74)', () => {
  it('C10: a storage failure at boot shows in the widget block, and leaves the full app\'s root alone', async () => {
    document.body.innerHTML = '<div id="health-tool-root"><p>full app</p></div><div class="hr-widget" data-widget="waist-to-height">&nbsp;</div>';
    await act(async () => { await startWidgets(); await new Promise((r) => setTimeout(r, 50)); });
    expect(fullAppPanel).not.toHaveBeenCalled();
    expect(document.getElementById('health-tool-root')!.innerHTML).toBe('<p>full app</p>');
    const block = document.querySelector('.hr-widget')!;
    expect(block.querySelector('[role="alert"] h3')?.textContent).toBe('Your saved record did not load');
    expect(block.textContent).toContain('The saved record could not be read'); // the storage failure itself reached the block
    expect(block.innerHTML).not.toMatch(/Dr Brad|drstanfield|mailto/i);
  });

  it('C9: waits for the page\'s markup when the script runs before it, and starts at once after', () => {
    const listeners: Array<() => void> = [];
    const loading = { readyState: 'loading', addEventListener: (_: string, fn: () => void) => listeners.push(fn) } as unknown as Document;
    const start = vi.fn();
    whenReady(start, loading);
    expect(start).not.toHaveBeenCalled();
    listeners.forEach((fn) => fn());
    expect(start).toHaveBeenCalledTimes(1);
    whenReady(start, { readyState: 'interactive' } as Document);
    expect(start).toHaveBeenCalledTimes(2);
  });
});

it.each(['open', 'interrupted'] as const)('US-09 AC80 protects the host form on an %s widget page', async mode => {
  vi.resetModules();
  localStorage.clear();
  const signal = 'health_roadmap_log_off_signal';
  const reload = vi.fn();
  vi.stubGlobal('location', { ...location, reload });
  try {
    const { startWidgets } = await import('./widgets');
    const { healthWritesAllowed } = await import('../src/lib/storage');
    const { initRoadmapStore } = await import('../src/lib/roadmap-data');
    if (mode === 'open') vi.mocked(initRoadmapStore).mockResolvedValueOnce(undefined);
    document.body.innerHTML = '<form><input></form><div class="hr-widget" data-widget="waist-to-height"></div>';
    const input = document.querySelector('input')!;
    input.value = 'draft';
    const block = document.querySelector<HTMLElement>('.hr-widget')!;
    localStorage.setItem('theme', 'keep');
    if (mode === 'open') {
      await act(async () => { await startWidgets(); });
      expect(block.style.display).toBe('');
      localStorage.setItem(signal, '1');
      window.dispatchEvent(new StorageEvent('storage', { key: signal }));
      expect(block.style.display).toBe('none');
      expect(document.body.style.display).toBe('');
      expect(healthWritesAllowed()).toBe(false);
      localStorage.setItem('health_roadmap_log_off_id', 'next');
      localStorage.removeItem(signal);
      await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: signal })); });
    } else {
      localStorage.setItem(signal, '1');
      await act(async () => {
        void startWidgets();
        expect(block.style.display).toBe('none');
        await vi.waitFor(() => expect(localStorage.getItem(signal)).toBeNull());
      });
    }
    expect(block.style.display).toBe('');
    expect(block.textContent).toBe('You logged off in another tab.');
    expect(document.body.style.display).toBe('');
    expect(document.querySelector('input')?.value).toBe('draft');
    expect(localStorage.getItem('theme')).toBe('keep');
    expect(reload).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    localStorage.clear();
  }
});

it.each(['fails', 'succeeds'] as const)('keeps blocks hidden after another tab logs off while the store opens and boot %s', async outcome => {
  vi.resetModules();
  localStorage.clear();
  const { startWidgets } = await import('./widgets');
  const { initRoadmapStore } = await import('../src/lib/roadmap-data');
  let resolve!: () => void;
  let reject!: (error: StorageError) => void;
  const opening = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
  vi.mocked(initRoadmapStore).mockClear().mockReturnValueOnce(opening);
  const signal = 'health_roadmap_log_off_signal';
  try {
    document.body.innerHTML = '<div class="hr-widget" data-widget="waist-to-height"></div>'.repeat(2);
    const blocks = document.querySelectorAll<HTMLElement>('.hr-widget');
    let started!: Promise<void>;
    await act(async () => { started = startWidgets(); });
    expect(initRoadmapStore).toHaveBeenCalledTimes(1);
    for (const block of blocks) expect(block.textContent).toBe('Loading…');
    localStorage.setItem(signal, '1');
    window.dispatchEvent(new StorageEvent('storage', { key: signal }));
    for (const block of blocks) expect(block.style.display).toBe('none');

    await act(async () => {
      if (outcome === 'fails') reject(new StorageError('The saved record could not be read', 'local', undefined, undefined, undefined, 'no-answer'));
      else resolve();
      await started;
    });
    for (const block of blocks) {
      expect(block.style.display).toBe('none');
      expect(block.querySelector('[role="alert"]')).toBeNull();
      expect(block.textContent).toBe('Loading…');
    }
  } finally {
    localStorage.clear();
  }
});

it('US-09 AC86 shows retry in each block when resumed log-off is refused', async () => {
  vi.resetModules();
  vi.doUnmock('./load-failure');
  const { startWidgets } = await import('./widgets');
  localStorage.setItem('health_roadmap_log_off_signal', '1');
  const remove = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {});
  try {
    document.body.innerHTML = '<div class="hr-widget" data-widget="waist-to-height"></div>'.repeat(2);
    await act(async () => { await startWidgets(); });
    for (const block of document.querySelectorAll<HTMLElement>('.hr-widget')) {
      expect(block.style.display).toBe('');
      const alert = block.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain('Something went wrong — please retry.');
      expect(alert?.textContent).toContain('Reload the page to try again.');
    }
  } finally {
    remove.mockRestore();
    localStorage.clear();
  }
});
