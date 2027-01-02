// @vitest-environment jsdom
/** US-14 AC21: the document viewer stays open only while its document is in the list. The whole page over a real store;
 *  only the original's bytes are a fake. Synthetic documents. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import { createEmptyFile, createMeasurement, type FileDocument, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { getEraseIdentity, initRoadmapStore } from '../lib/roadmap-data';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { REMOTE_CHANGED_EVENT, RoadmapStore } from '../storage/roadmap-store';
import { settle, useHealthToolLifecycle } from '../testing/health-tool-harness';

const original = vi.hoisted(() => ({ read: vi.fn<() => Promise<Blob | null>>() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (real) => ({ ...(await real<object>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/roadmap-data', async (real) => ({ ...(await real<object>()), readDocumentFile: original.read }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));

import { HealthTool } from './HealthTool';

const T0 = '2026-12-01T10:00:00.000Z';
const row = (id: string, more: Partial<FileDocument> = {}): FileDocument => ({
  id, title: `Letter ${id}`, type: 'clinic_letter', date: '2026-11-01', fileRef: `Letters/${id}.pdf`, contentHash: `sha256-${id}`,
  mimeType: 'application/pdf', extractedText: `Text of ${id}.`, addedAt: T0, ...more,
});

/** The record as another device left it, then the page's own re-read of it. */
async function arrives(documents: FileDocument[], erases = 0) {
  const empty = createEmptyFile({ deviceId: 'other', now: T0 });
  const file: RoadmapFile = {
    ...empty, documents, meta: { ...empty.meta, ...(erases && { eraseEpoch: erases, erasedAt: '2026-12-02T10:00:00.000Z' }) },
    profile: { ...empty.profile, sex: 'male', heightCm: 180, birthYear: 1974, birthMonth: 1 },
    measurements: [createMeasurement({ id: 'w80', metricType: 'weight', value: 80, recordedAt: '2026-11-10', createdAt: T0 })],
  };
  const disk = new LocalStorageAdapter();
  await disk.write(ROADMAP_FILE_NAME, file, (await disk.read(ROADMAP_FILE_NAME)).version);
  await initRoadmapStore(new LocalStorageAdapter());
  const detail = erases ? { erase: getEraseIdentity() } : undefined;
  act(() => { window.dispatchEvent(new CustomEvent(REMOTE_CHANGED_EVENT, { detail })); });
  await settle(50);
}

const viewer = () => document.querySelector<HTMLDialogElement>('.doc-lightbox-dialog');
const listed = () => [...document.querySelectorAll('.health-record-title')].map((el) => el.textContent);
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

/** The page with `a` and `b` in its list, and `a` open. */
async function opened() {
  await arrives([row('a'), row('b')]);
  render(<HealthTool />);
  await settle(50);
  fireEvent.click(screen.getByText('Letter a'));
  expect(viewer()!.textContent).toContain('Text of a.');
  return viewer()!;
}

useHealthToolLifecycle();
const showModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
beforeAll(() => { HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', ''); }; });
afterAll(() => { if (showModal) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', showModal); });
const open = vi.fn();
beforeEach(() => {
  vi.spyOn(RoadmapStore.prototype, 'startLiveRefresh').mockImplementation(() => () => {});
  vi.stubGlobal('open', open);
  Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: vi.fn() });
});
afterEach(() => { open.mockClear(); });

describe('US-14 AC21: the viewer closes when its document leaves the list', () => {
  it('an erase and a new document arrive in one read', async () => {
    await opened();
    await arrives([row('new')], 1);
    expect(listed()).toEqual(['Letter new']);
    expect(viewer()).toBeNull();
    expect(document.body.textContent).not.toContain('Text of a.');
  });

  it('another device deletes only that document; the focus goes to no other row, and the page scrolls again', async () => {
    await opened();
    await arrives([row('a', { deleted: true }), row('b')]);
    expect([listed(), viewer()]).toEqual([['Letter b'], null]);
    expect([document.activeElement, document.documentElement.style.overflowY]).toEqual([document.body, '']);
  });

  it('a later list that holds the document again does not open the viewer, and its row does', async () => {
    await opened();
    await arrives([row('b')]);
    await arrives([row('a'), row('b')]);
    expect([listed().length, viewer()]).toEqual([2, null]);
    fireEvent.click(screen.getByText('Letter a'));
    expect(viewer()!.textContent).toContain('Text of a.');
  });

  it('a later upload of the same file, which is a new document, closes the earlier one', async () => {
    await opened();
    await arrives([row('a', { deleted: true }), row('b'), row('a2', { contentHash: 'sha256-a' })]);
    expect([listed().includes('Letter a2'), viewer()]).toEqual([true, null]);
  });

  it('the link to the original goes with the viewer', async () => {
    original.read.mockResolvedValue(new Blob(['%PDF-1.4']));
    await opened();
    press('View original file');
    expect(await screen.findByRole('link', { name: 'View original file' })).toBeTruthy();
    await arrives([row('b')]);
    expect([viewer(), screen.queryByRole('link', { name: 'View original file' })]).toEqual([null, null]);
  });

  it('a file still being read then opens nothing', async () => {
    let arrive!: (blob: Blob) => void;
    original.read.mockReturnValue(new Promise((done) => { arrive = done; }));
    await opened();
    press('View original file');
    await arrives([row('b')]);
    await act(async () => { arrive(new Blob(['%PDF-1.4'])); });
    expect([viewer(), open.mock.calls.length]).toEqual([null, 0]);
  });

  it('the Delete question goes too, and is not carried to the next document', async () => {
    await opened();
    press('Delete Document');
    expect(screen.getByRole('button', { name: 'Confirm Delete' })).toBeTruthy();
    await arrives([row('b')]);
    expect(viewer()).toBeNull();
    fireEvent.click(screen.getByText('Letter b'));
    expect(screen.getByRole('button', { name: 'Delete Document' })).toBeTruthy();
  });
});

describe('US-14 AC21: any other read leaves the viewer as it was', () => {
  it.each<[string, FileDocument[]]>([
    ['the same list', [row('a'), row('b')]],
    ['another document gone', [row('a')]],
    ['another document changed, and one added', [row('a'), row('b', { title: 'Renamed' }), row('c')]],
  ])('%s: the same dialog, its scroll, its Delete question and its focus stay, and a file being read still opens', async (_name, next) => {
    let arrive!: (blob: Blob) => void;
    original.read.mockReturnValue(new Promise((done) => { arrive = done; }));
    const dialog = await opened();
    const text = dialog.querySelector('.doc-lightbox-content')!;
    text.scrollTop = 120;
    press('View original file');
    press('Delete Document');
    const question = screen.getByRole('button', { name: 'Confirm Delete' });
    question.focus();
    await arrives(next);
    expect(viewer()).toBe(dialog);
    expect([dialog.querySelector('.doc-lightbox-content') === text, text.scrollTop, document.activeElement]).toEqual([true, 120, question]);
    expect(question.textContent).toBe('Confirm Delete');
    await act(async () => { arrive(new Blob(['%PDF-1.4'])); });
    expect(open).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'View original file' })).toBeTruthy();
  });

  it('a document opened just before the read lands stays open', async () => {
    await arrives([row('a'), row('b')]);
    render(<HealthTool />);
    await settle(50);
    act(() => { window.dispatchEvent(new Event(REMOTE_CHANGED_EVENT)); });
    fireEvent.click(screen.getByText('Letter b'));
    const dialog = viewer();
    await settle(50);
    expect([dialog?.textContent?.includes('Text of b.'), viewer() === dialog]).toEqual([true, true]);
  });
});
