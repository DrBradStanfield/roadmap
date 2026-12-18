// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor, fireEvent, type RenderResult } from '@testing-library/react';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { ROADMAP_FILE_NAME } from '@roadmap/health-core/adapter';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import {
  addMeasurement,
  flushRoadmapStore,
  initRoadmapStore,
  saveChangedMeasurements,
  saveMedication, getShownErase,
} from '../lib/roadmap-data';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { addPressure } from '../testing/health-tool-harness';
import { bmiOnRow } from '../testing/plan-on-page';
import { openRecordSheet } from '../testing/record-sheet';

interface GuestRecord {
  sex?: 'male';
  birthYear?: number;
  birthMonth?: number;
  /** cm; 178 unless given. */
  height?: number;
  weight: number;
  waist?: number;
  hba1c?: number;
  triglycerides?: number;
  bp?: [number, number];
  /** Lipids in mmol/L. */
  lipids?: { total?: number; hdl?: number; ldl?: number };
  /** [medication key, drug name, dose in mg] */
  meds?: [string, string, number?][];
}

/** A guest whose record holds these values, and the page showing it. Born
 *  January 1980 unless the record says otherwise: medicine cards need a known
 *  adult age (US-07 AC6), and the whole form a birth month and year (US-62
 *  AC13). `birthYear: undefined` is a guest with no birth year. */
async function guestWith(r: GuestRecord): Promise<RenderResult> {
  const day = '2026-09-01';
  const birthYear = 'birthYear' in r ? r.birthYear : 1980;
  if (!('birthYear' in r) && !r.birthMonth) r = { ...r, birthMonth: 1 };
  await initRoadmapStore(new LocalStorageAdapter());
  await saveChangedMeasurements({
    ...(r.sex ? { sex: r.sex } : {}), ...(birthYear ? { birthYear } : {}),
    ...(r.birthMonth ? { birthMonth: r.birthMonth } : {}), ...(r.height === 0 ? {} : { heightCm: r.height ?? 178 }),
  }, {}, getShownErase());
  await addMeasurement('weight', r.weight, day, getShownErase());
  if (r.waist) await addMeasurement('waist', r.waist, day, getShownErase());
  if (r.hba1c) await addMeasurement('hba1c', r.hba1c, day, getShownErase());
  if (r.triglycerides) await addMeasurement('triglycerides', r.triglycerides, day, getShownErase());
  if (r.bp) {
    await addPressure(r.bp[0], r.bp[1], day);
  }
  if (r.lipids?.total) await addMeasurement('total_cholesterol', r.lipids.total, day, getShownErase());
  if (r.lipids?.hdl) await addMeasurement('hdl', r.lipids.hdl, day, getShownErase());
  if (r.lipids?.ldl) await addMeasurement('ldl', r.lipids.ldl, day, getShownErase());
  for (const [key, drug, dose] of r.meds ?? []) await saveMedication(key, drug, dose ?? null, dose ? 'mg' : null, getShownErase());
  await flushRoadmapStore();
  // The store refuses a birth year out of range (US-02 AC5); a record holding
  // one (an older app's, another writer's) is written as it would arrive.
  if (birthYear && birthYear < 1900) {
    const adapter = new LocalStorageAdapter();
    const { body, version } = adapter.readSync(ROADMAP_FILE_NAME) as { body: RoadmapFile; version: string | null };
    adapter.writeSync(ROADMAP_FILE_NAME, { ...body, profile: { ...body.profile, birthYear } }, version);
    await initRoadmapStore(new LocalStorageAdapter());
  }
  return render(<HealthTool />);
}

/** The BMI on the plan, once the plan has read the record: its tile under the
 *  onboarding, else the weight row's target line (US-62 AC21, AC25). */
const bmiTile = (container: HTMLElement) => Array.from(container.querySelectorAll('.stat-card'))
  .find((c) => c.querySelector('.stat-label')?.textContent === 'BMI')?.querySelector('.stat-value')?.textContent ?? bmiOnRow(container);

const SAVED_WEIGHT_MIRROR = JSON.stringify({
  inputs: { heightCm: 178, sex: 'male' },
  previousMeasurements: [{ id: 'm1', metricType: 'weight', value: 80, recordedAt: '2026-09-01T12:00:00.000Z', createdAt: '2026-09-01T12:00:00.000Z' }],
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  // Wide desktop: the plan and the form both on screen.
  vi.stubGlobal('matchMedia', (q: string) => ({
    matches: q.includes('min-width'), media: q, addEventListener() {}, removeEventListener() {},
  }));
  Element.prototype.scrollIntoView ??= () => {}; // jsdom has no layout to scroll
});
afterEach(async () => {
  cleanup();
  await flushRoadmapStore();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('US-06 AC5: the vitals matrix takes its weight and waist targets from the plan', () => {
  /** The matrix's reference label for a row, once the matrix is on the page. */
  const matrixTarget = (container: HTMLElement, row: string) => waitFor(() => {
    const name = Array.from(container.querySelectorAll('.bt-row')).find((r) => r.textContent?.includes(row));
    const label = name?.querySelector('.bt-ref-label')?.textContent;
    if (!label) throw new Error('no vitals matrix on the page');
    return label;
  });
  // A saved weight in the legacy mirror opens the matrix at mount.
  beforeEach(() => localStorage.setItem('health_roadmap_data', SAVED_WEIGHT_MIRROR));

  it("with a plan, the weight target is the plan's ideal body weight and the waist target the plan's own waist line", async () => {
    const view = await guestWith({ sex: 'male', weight: 80, waist: 85 });
    await waitFor(() => expect(bmiTile(view.container)).toBe('25.2'));
    // The ideal body weight's tile sits on the weight row's page (US-62 AC26).
    fireEvent.click([...view.container.querySelectorAll('.md-row')].find(r => r.querySelector('.md-row-label')?.textContent === 'Weight')!);
    const ibw = Array.from(view.container.querySelectorAll('.md-page .stat-card'))
      .find((c) => c.querySelector('.stat-label')?.textContent === 'Ideal body weight')?.querySelector('.stat-value')?.textContent;
    fireEvent.click(view.getByRole('button', { name: '‹ Back' }));
    expect(await matrixTarget(view.container, 'Weight')).toBe(`Target: ${ibw}`);
    // At 178 cm the plan's ratio rounds to 0.50 from 88.11 cm: 88 cm is
    // healthy and 89 cm elevated, so the label is the first elevated value.
    expect(await matrixTarget(view.container, 'Waist')).toBe('Target: <89 cm');
  });

  /** The status ticks on the waist row. */
  const waistTicks = (container: HTMLElement) => Array.from(
    Array.from(container.querySelectorAll('.bt-row')).find((r) => r.textContent?.includes('Waist'))
      ?.querySelectorAll('.bt-status-tick') ?? [],
  ).map((t) => t.className.replace('bt-status-tick ', ''));

  it('a waist of 88.6 cm at 178 cm is 0.50 to the plan, so the matrix flags it too', async () => {
    const view = await guestWith({ sex: 'male', weight: 82.4, waist: 88.6 }); // WHtR 0.4978, 0.50 rounded
    expect(await matrixTarget(view.container, 'Waist')).toBe('Target: <89 cm');
    await waitFor(() => expect(waistTicks(view.container)).toContain('bt-status-warn'));
    expect(waistTicks(view.container)).not.toContain('bt-status-ok');
  });

  it('a waist of 87.9 cm at 178 cm is healthy to the plan and the matrix', async () => {
    const view = await guestWith({ sex: 'male', weight: 82.4, waist: 87.9 }); // WHtR 0.4938
    expect(await matrixTarget(view.container, 'Waist')).toBe('Target: <89 cm');
    await waitFor(() => expect(waistTicks(view.container)).toContain('bt-status-ok'));
  });

  it('a height the plan sets aside as invalid gives the matrix no weight or waist target', async () => {
    const view = await guestWith({ sex: 'male', height: 260, weight: 80, waist: 85, lipids: { ldl: 2 } }); // above the 250 cm bound; the blood test opens the whole form
    expect(await matrixTarget(view.container, 'Weight')).toBe('Set height to see target');
    expect(await matrixTarget(view.container, 'Waist')).toBe('Set height to see target');
  });
});

describe('AC29 medicine rows are independent of measurements', () => {
  it.each([60, 101])('shows the same six classes at %i kg, without steps or hints', async weight => {
    const view = await guestWith({ sex: 'male', weight, lipids: { ldl: 4.2 }, meds: [['glp1', 'semaglutide_injection', 1]] });
    await waitFor(() => expect(view.container.querySelectorAll('[data-topic="weight"] .mh-record-row')).toHaveLength(2));
    expect(view.container.querySelectorAll('[data-topic="cholesterol"] .mh-record-row')).toHaveLength(4);
    const sheet = openRecordSheet(view, /^GLP-1/);
    expect((sheet.getByLabelText('Dose') as HTMLSelectElement).value).toBe('1');
    fireEvent.change(sheet.getByLabelText('Dose'), { target: { value: 'typed' } });
    fireEvent.change(sheet.getByRole('textbox', { name: 'Dose mg' }), { target: { value: '1.3' } });
    fireEvent.click(sheet.getByText('Cancel'));
    expect(view.container.querySelector('dialog, .med-step-hint, #glp1-escalation')).toBeNull();
    expect((openRecordSheet(view, /^GLP-1/).getByLabelText('Dose') as HTMLSelectElement).value).toBe('1');
  });
});
