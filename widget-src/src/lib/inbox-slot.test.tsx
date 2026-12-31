// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { InboxSlot } from './inbox-slot';
import { BACKEND_KEY } from './storage';
import { sendUploadLoad } from './upload-loader';

import { setInboxSource } from '../storage/inbox-lifetime';
import { DropboxAdapter } from '../storage/dropbox';
import { MemoryAdapter } from '@roadmap/health-core/memory-adapter';
import { RoadmapStore } from '../storage/roadmap-store';

const flags = vi.hoisted(() => ({ SHOPIFY_SURFACE: true, LOCAL_FIRST: true }));
vi.mock('./build-flags', () => flags);
vi.mock('./upload-loader', () => ({ useUploadCode: () => null, sendUploadLoad: vi.fn() }));
beforeEach(() => { flags.SHOPIFY_SURFACE = true; localStorage.clear(); setInboxSource(null); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each([
  [false,'dropbox'], [true,'drive'], [true,'github'], [true,'self-host'], [true,'local'],
] as const)('US-82 AC10 hides every entry and loads nothing on surface %s with %s', (shopify,id) => {
  flags.SHOPIFY_SURFACE = shopify;
  localStorage.setItem(BACKEND_KEY, id);
  const databases = vi.fn();
  vi.stubGlobal('indexedDB', { databases });
  vi.stubGlobal('fetch', vi.fn());
  const { container } = render(<>
    <InboxSlot place="plan" units="si"/>
    <InboxSlot place="settings" units="si"/>
    <InboxSlot place="picker" units="si"/>
  </>);
  expect(container.childNodes).toHaveLength(0);
  expect(databases).not.toHaveBeenCalled();
  expect(sendUploadLoad).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('US-82 AC10 waits for a connected adapter before loading the upload window', () => {
  flags.SHOPIFY_SURFACE = true;
  localStorage.setItem(BACKEND_KEY, 'dropbox');
  render(<InboxSlot place="settings" units="si"/>);
  expect(sendUploadLoad).not.toHaveBeenCalled();
});

it('US-82 AC10 loads the picker only on Shopify for the connected Dropbox', async () => {
  localStorage.setItem(BACKEND_KEY, 'dropbox');
  localStorage.setItem('health_roadmap_dropbox_tokens', JSON.stringify({
    accessToken: 'test', refreshToken: 'connected', expiresAt: Date.now() + 3600000,
  }));
  const adapter = new DropboxAdapter({clientId:'test', redirectUri:''});
  setInboxSource(await RoadmapStore.create(new MemoryAdapter()), adapter);
  flags.SHOPIFY_SURFACE = false;
  const view = render(<InboxSlot place="picker" units="si"/>);
  expect(sendUploadLoad).not.toHaveBeenCalled();
  flags.SHOPIFY_SURFACE = true;
  view.rerender(<InboxSlot place="picker" units="si"/>);
  await waitFor(() => expect(sendUploadLoad).toHaveBeenCalledWith({type:'intent'}));
});
