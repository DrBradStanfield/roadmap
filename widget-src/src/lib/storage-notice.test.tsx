// @vitest-environment jsdom
/**
 * US-09 AC5 — the plan's storage card says where the record lives, and every
 * mention of Dropbox or Google Drive opens the picker. The Starting Info and
 * PDF-box sentences are gone (Brad 2026-11-02).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';
import { UPLOAD_EXPLAINER_TEXT } from '@roadmap/health-core/upload-text';
import {
  OPEN_PICKER_EVENT,
  PICKER_TITLE,
  PLAN_STORAGE_CTA,
  PLAN_STORAGE_NOTICE,
  StorageSentence,
} from './storage-notice';

afterEach(cleanup);

describe('US-09 AC5 — every mention opens the picker', () => {
  it('plan: "Dropbox or Google Drive" is a focusable button that opens the picker', () => {
    const open = vi.fn();
    window.addEventListener(OPEN_PICKER_EVENT, open);
    const { getByRole, container } = render(<StorageSentence surface="plan" className="hr-sync-detail" />);
    const link = getByRole('button', { name: 'Dropbox or Google Drive' });
    expect(link.tabIndex).toBe(0);
    link.focus();
    expect(document.activeElement).toBe(link);
    fireEvent.click(link);
    window.removeEventListener(OPEN_PICKER_EVENT, open);
    expect(open).toHaveBeenCalledTimes(1);
    // The whole sentence renders around the link — the split cannot drop text.
    expect(container.textContent).toBe(PLAN_STORAGE_NOTICE);
    expect(container.querySelector('p')!.className).toBe('hr-storage-notice hr-sync-detail');
  });
});

describe('US-09 AC5 — locked copy', () => {
  it('says our server, never Dr Brad’s servers, and carries no em dash', () => {
    // The upload window's reader sentences and connect text show on both stores (US-12 AC32).
    const upload = [...Object.values(UPLOAD_EXPLAINER_TEXT.reader), UPLOAD_EXPLAINER_TEXT.connectText];
    for (const copy of [PLAN_STORAGE_NOTICE, PLAN_STORAGE_CTA, ...upload]) {
      expect(copy).not.toMatch(/—/);
      expect(copy).not.toMatch(/Dr Brad/);
    }
    expect(UPLOAD_EXPLAINER_TEXT.reader.server).toContain('our server');
    // 2026-10-30: "Nothing is stored on our server" was false beside a chat that
    // keeps question rows; the claim is now about the record and the files only.
    // It names the record outright, so it stays true beside a bubble reply
    // that quotes a value (US-15 AC8).
    for (const copy of [PLAN_STORAGE_NOTICE, ...upload]) expect(copy).not.toContain('Nothing is stored');
    expect(PLAN_STORAGE_NOTICE).toContain('Our server never stores your health record.');
    expect(PLAN_STORAGE_NOTICE).not.toMatch(/never stores it\b/);
    // US-62 AC34 (Brad 2026-11-09): the button names where the record goes; the picker keeps the question.
    expect(PLAN_STORAGE_CTA).toBe('Keep my record in Dropbox or Google Drive');
    expect(PICKER_TITLE).toBe('Where do you want to keep your health record?');
  });

  it('pins the approved sentence word for word', () => {
    expect(PLAN_STORAGE_NOTICE).toBe(
      'Your health record is yours, and yours alone. Keep it in your own Dropbox or Google Drive. Our server never stores your health record.',
    );
  });
});
