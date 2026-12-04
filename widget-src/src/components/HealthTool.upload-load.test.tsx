// @vitest-environment jsdom
/**
 * US-12 AC34 on the whole page, cold: the upload window's code is not loaded when "Upload labs" is pressed. The
 * press opens the window's frame at once with "Preparing upload..." and Cancel, and the real window takes its place
 * when the chunk lands, with the focus on its title. The whole widget renders over a real RoadmapStore with the real
 * lazy import of UploadModal; only the chunk's arrival is held back, and the network edges are stubbed.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, waitFor, act, screen } from '@testing-library/react';
import { UPLOAD_TEXT } from '@roadmap/health-core/upload-text';
import { RoadmapStore } from '../storage/roadmap-store';
import { checkLabImportQuota } from '../lib/upload-api';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';

const gate = vi.hoisted(() => ({ open: () => {}, held: null as Promise<void> | null }));
vi.mock('../upload-import', async (importOriginal) => {
  const real = await importOriginal<typeof import('../upload-import')>();
  return { importUpload: async (attempt: number) => { await gate.held; return real.importUpload(attempt); } };
});
vi.mock('../lib/upload-bundle', () => import('../testing/upload-stub'));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('../lib/upload-api', () => ({ checkLabImportQuota: vi.fn(), labImport: vi.fn() }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle();
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; }; // jsdom has none
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(() => () => {});
  vi.mocked(checkLabImportQuota).mockResolvedValue({ allowed: true, remaining: 60 });
  gate.held = new Promise((resolve) => { gate.open = resolve; });
});
afterEach(() => { gate.open(); });

describe('US-12 AC34: a cold press on the whole page', () => {
  it('opens the frame at once with "Preparing upload..." and Cancel; the window takes its place when the chunk lands', async () => {
    await seedGuest({ birthYear: 1974, birthMonth: 1, sex: 'male', heightCm: 178 }, [['weight', 82]]);
    render(<HealthTool />);
    const button = (await screen.findAllByRole('button', { name: 'Upload labs' }))[0];
    fireEvent.click(button);
    expect(screen.getByText(UPLOAD_TEXT.preparing)).toBeTruthy();
    expect(screen.getByRole('button', { name: UPLOAD_TEXT.cancel })).toBeTruthy();
    expect(document.querySelector('.upload-modal-header h3')?.textContent).toBe('Upload Health Records');
    expect(document.querySelector('.upload-dropzone, .upload-connect-first')).toBeNull();
    await act(async () => { gate.open(); });
    await waitFor(() => expect(document.querySelector('.upload-dropzone, .upload-connect-first')).not.toBeNull());
    expect(screen.queryByText(UPLOAD_TEXT.preparing)).toBeNull();
    expect(document.querySelectorAll('.upload-modal')).toHaveLength(1);
    expect(document.activeElement?.textContent).toBe('Upload Health Records');
  });
});
