// @vitest-environment jsdom
/**
 * US-12 AC33: the upload bundle is an ES module, and a browser keeps a module's failed fetch for the
 * rest of the tab. So after a failed load the loader asks again under a new URL (`?retry=<n>`), and
 * a second attempt in the same tab fetches the bundle again. Synthetic: jsdom loads no script, so the
 * test runs each script's onerror or onload itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUploadBundleLoader } from './upload-bundle';
import type { HealthUploadAPI } from '../upload-entry';

const BUNDLE = 'https://cdn.example/extensions/x/assets/health-upload.js';
let scripts: HTMLScriptElement[];

beforeEach(() => {
  delete window.HealthUpload;
  const root = document.createElement('div');
  root.id = 'health-tool-root';
  root.dataset.uploadUrl = BUNDLE;
  document.body.appendChild(root);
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

describe('the upload bundle loads again after a failed fetch (US-12 AC33)', () => {
  it('asks for the bundle under ?retry=1, then ?retry=2, and reads it once one loads', async () => {
    const load = createUploadBundleLoader();
    const first = load();
    expect(scripts.map((s) => [s.type, s.src])).toEqual([['module', BUNDLE]]);
    scripts[0].onerror!(new Event('error'));
    await expect(first).rejects.toThrow('Failed to load upload bundle');

    const second = load();
    expect(scripts[1].src).toBe(`${BUNDLE}?retry=1`);
    scripts[1].onerror!(new Event('error'));
    await expect(second).rejects.toThrow('Failed to load upload bundle');

    const third = load();
    expect(scripts[2].src).toBe(`${BUNDLE}?retry=2`);
    const api = { isPdf: () => false } as unknown as HealthUploadAPI;
    window.HealthUpload = api;
    scripts[2].onload!(new Event('load'));
    await expect(third).resolves.toBe(api);
    await expect(load()).resolves.toBe(api);
    expect(scripts).toHaveLength(3);
  });
});
