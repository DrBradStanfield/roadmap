// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { ChatContextPayload } from '@roadmap/health-core/chat-context';
import { importHealthRecordMedications } from '@roadmap/health-core/health-records-medications';
import { ctx, sample } from '@roadmap/health-core/medication-provider.fixtures';
import { initRoadmapStore, recordFileSync } from '../lib/roadmap-data';
import { trackProductEvent } from '../lib/server-api';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { seedGuest, settle, stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { HealthTool } from './HealthTool';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
const chat = vi.hoisted(() => ({ read: null as null | (() => ChatContextPayload | null) }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: ({ guestInputs }: { guestInputs: typeof chat.read }) => { chat.read = guestInputs; return null; } }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
// Exercise the heading's product event without opening the unrelated lab dialog in jsdom.
vi.mock('../lib/upload-loader', async original => ({ ...await original<typeof import('../lib/upload-loader')>(), pressUpload: vi.fn() }));

useHealthToolLifecycle();
beforeEach(async () => {
  trackLiveRefresh();
});
afterEach(stopLiveRefresh);

const title = 'From Health Records';
// MedicationImportTests.order plus the separate resource types in MedicationReviewTests.
const medicines = [
  sample('Lipitor 20 mg'),
  sample('Metformin', { dosage: [{ text: '500 mg with dinner' }] }, 'MedicationStatement'),
  sample('Metformin', { status: 'completed', whenHandedOver: '2026-12-02' }, 'MedicationDispense'),
  sample('Metformin', { dosageInstruction: [{ text: 'One daily' }], dateWritten: '2026-12-02' }, 'MedicationOrder', '1.0.2'),
];

async function renderRecord(batch: typeof medicines) {
  const adapter = new LocalStorageAdapter();
  const { version } = await adapter.read(ROADMAP_FILE_NAME);
  const { file } = importHealthRecordMedications(recordFileSync()!, batch, ctx);
  await adapter.write(ROADMAP_FILE_NAME, file, version);
  await initRoadmapStore(adapter);
  const before = structuredClone(recordFileSync());
  chat.read = null;
  vi.mocked(trackProductEvent).mockClear();
  return { view: render(<HealthTool/>), before };
}

async function open(batch: typeof medicines) {
  await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1 }, [['weight', 70], ['ldl', 3.5]], [['statin', 'atorvastatin', 10]]);
  const { view, before } = await renderRecord(batch);
  await screen.findByText('Your cholesterol medications');
  const context = await waitFor(() => {
    const payload = chat.read?.();
    expect(payload?.medications).toContainEqual({ medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10 });
    return payload;
  });
  await settle();
  expect(recordFileSync()).toEqual(before);
  return { view, context };
}

function cholesterolEvents() {
  const topic = screen.getByText('Your cholesterol medications').closest<HTMLElement>('[data-topic="cholesterol"]')!;
  fireEvent.click(within(topic).getByText('Upload labs'));
  expect(trackProductEvent).toHaveBeenCalledWith('upload_labs_opened', { placement: 'cholesterol' });
  return [...vi.mocked(trackProductEvent).mock.calls];
}

function card() {
  const root = screen.getByText(title).closest<HTMLElement>('.section-card')!;
  expect(root.closest('[data-topic]')).toBeNull();
  expect(root.parentElement?.classList.contains('mh-topics')).toBe(true);
  return root;
}

it('US-78 AC7 hides provider medicines while the form is incomplete', async () => {
  await seedGuest({});
  const { view } = await renderRecord(medicines);
  await settle();
  expect(view.container.querySelector('.mh-page')).toBeTruthy();
  expect(view.container.querySelector('.mh-topics')).toBeNull();
  expect(screen.queryByText(title)).toBeNull();
});

it('US-78 AC7 shows one card after the topics only when provider medicines exist', async () => {
  const empty = await open([]);
  expect(screen.queryByText(title)).toBeNull();
  const baseline = cholesterolEvents();
  empty.view.unmount();
  const full = await open(medicines);
  fireEvent.click(within(full.view.container.querySelector<HTMLElement>('.mh-pills')!).getByText('Blood tests'));
  expect(screen.getAllByText(title)).toHaveLength(1);
  const root = card();
  expect(root.parentElement?.lastElementChild).toBe(root);
  expect(within(root).getByText('Imported by the Health Roadmap iPhone app. Review them there.')).toBeTruthy();
  expect(root.querySelector('button,input,select,textarea,a,dialog,[role="button"],[tabindex]')).toBeNull();
  expect([...root.querySelectorAll('h5')].map(h => h.textContent)).toEqual(['Current', 'Past']);
  const [current, past] = within(root).getAllByRole('list');
  const groups = within(current).getAllByRole('listitem');
  expect(groups).toHaveLength(2);
  const rows = (group: HTMLElement) => [...group.children].map(row => [...row.children].map(field => field.textContent));
  expect(rows(groups[0])).toEqual([['Lipitor 20 mg', 'Not supplied', 'Prescription · Active', 'Not supplied']]);
  expect(rows(groups[1])).toEqual(expect.arrayContaining([
    ['Metformin', '500 mg with dinner', 'Reported · Active', 'Not supplied'],
    ['Metformin', 'One daily', 'Prescription · Active', 'Prescribed 2 Dec 2026'],
  ]));
  expect(rows(within(past).getByRole('listitem'))).toEqual([['Metformin', 'Not supplied', 'Supplied · Completed', 'Supplied 2 Dec 2026']]);
  expect(full.context).toEqual(empty.context);
  expect(cholesterolEvents()).toEqual(baseline);
});

it('keeps hostile names and directions in text nodes and omits an empty Past section', async () => {
  const name = '<img src=x onerror=alert(1)> javascript:alert(2)' + 'a'.repeat(300);
  const text = '<a href="javascript:alert(3)">Directions</a>';
  await open([sample(name, { dosageInstruction: [{ text }] })]);
  const root = card();
  expect(within(root).getByText(name).firstChild?.nodeType).toBe(Node.TEXT_NODE);
  expect(within(root).getByText(text).firstChild?.nodeType).toBe(Node.TEXT_NODE);
  expect(within(root).queryByText('Past')).toBeNull();
  expect(root.querySelector('img,a,[onerror],[href],[src]')).toBeNull();
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of element.attributes) expect(attribute.value).not.toMatch(/javascript:|onerror|<img|Directions/);
  }
});

it('keeps unclear versions and a withdrawal in Past and hides Current', async () => {
  await open([
    sample('First', { meta: { versionId: 'x' } }),
    sample('Second', { meta: { versionId: 'y' } }),
    sample('Old', { id: 'old', status: 'entered-in-error' }),
  ]);
  const list = within(card());
  expect(list.queryByText('Current')).toBeNull();
  expect(list.getByText('Past')).toBeTruthy();
  expect(list.getAllByText('Order unclear')).toHaveLength(2);
  expect(list.getByText('Prescription · Withdrawn')).toBeTruthy();
  expect(list.getByText('Withdrawn')).toBeTruthy();
});
