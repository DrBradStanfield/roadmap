// @vitest-environment jsdom
/**
 * US-12 AC33: the upload bundle is an ES module, and a browser keeps a module's failed fetch for the rest of the
 * tab. So after a failed load, or a load that left no `window.HealthUpload`, the loader asks again under a new URL
 * (`?retry=<n>`). The count is the page's, not one loader's: a remount (an erase) makes a new loader and must not
 * ask again for a URL that failed. Synthetic: jsdom loads no script, so each test runs its onerror or onload itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HealthUploadAPI } from '../upload-entry';

const BUNDLE = 'https://cdn.example/extensions/x/assets/health-upload.js';
let scripts: HTMLScriptElement[];

/** A fresh module each test: the failure count lives at module level. */
const loader = async () => (await import('./upload-bundle')).createUploadBundleLoader;

function host(url: string) {
  document.getElementById('health-tool-root')?.remove();
  const root = document.createElement('div');
  root.id = 'health-tool-root';
  root.dataset.uploadUrl = url;
  document.body.appendChild(root);
}

beforeEach(() => {
  vi.resetModules();
  delete window.HealthUpload;
  host(BUNDLE);
  scripts = [];
  vi.spyOn(document.head, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
    scripts.push(node as unknown as HTMLScriptElement);
    return node;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  document.getElementById('health-tool-root')?.remove();
  delete window.HealthUpload;
});

const api = { isPdf: () => false } as unknown as HealthUploadAPI;
const fail = async (attempt: Promise<HealthUploadAPI>, i: number) => {
  scripts[i].onerror!(new Event('error'));
  await expect(attempt).rejects.toThrow('Failed to load upload bundle');
};

describe('the upload bundle loads again after a failed fetch (US-12 AC33)', () => {
  it('asks for the bundle under ?retry=1, then ?retry=2, and reads it once one loads', async () => {
    const load = (await loader())();
    const first = load();
    expect(scripts.map((s) => [s.type, s.src])).toEqual([['module', BUNDLE]]);
    await fail(first, 0);
    const second = load();
    expect(scripts[1].src).toBe(`${BUNDLE}?retry=1`);
    await fail(second, 1);
    const third = load();
    expect(scripts[2].src).toBe(`${BUNDLE}?retry=2`);
    window.HealthUpload = api;
    scripts[2].onload!(new Event('load'));
    await expect(third).resolves.toBe(api);
    await expect(load()).resolves.toBe(api);
    expect(scripts).toHaveLength(3);
  });

  it('a load that leaves no window.HealthUpload counts as a failure: the next asks under ?retry=1', async () => {
    const load = (await loader())();
    const first = load();
    scripts[0].onload!(new Event('load'));
    await expect(first).rejects.toThrow('Upload bundle loaded but HealthUpload not found');
    void load();
    expect(scripts[1].src).toBe(`${BUNDLE}?retry=1`);
  });

  it('a URL that already has a query takes &retry=', async () => {
    host(`${BUNDLE}?v=123`);
    const load = (await loader())();
    await fail(load(), 0);
    void load();
    expect(scripts[1].src).toBe(`${BUNDLE}?v=123&retry=1`);
  });

  it('a new loader (the page remounted after an erase) keeps the count: it never asks again for a URL that failed', async () => {
    const create = await loader();
    await fail(create()(), 0);
    void create()();
    expect(scripts[1].src).toBe(`${BUNDLE}?retry=1`);
  });
});
