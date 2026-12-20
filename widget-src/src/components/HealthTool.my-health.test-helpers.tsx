/**
 * US-62 phase 5 (AC16 to AC26): My health, the web's one tab of numbers and
 * plan, the iPhone's (US-73). Rendered whole over a real RoadmapStore on
 * jsdom's localStorage, with synthetic records only.
 */
import { expect, vi } from 'vitest';
import { render, waitFor, type RenderResult } from '@testing-library/react';
import { addMeasurement, flushRoadmapStore, saveMedication, saveScreening, saveSupplement, getShownErase } from '../lib/roadmap-data';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { HealthTool } from './HealthTool';
import { seedOpenLabValues } from '../testing/seed-record';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
// The upload as the page opens it: a dialog while `open`, with a way out (US-73 AC14).
vi.mock('./UploadModal', () => ({
  UploadModal: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? <div role="dialog" aria-label="Upload labs"><button type="button" onClick={onClose}>Close upload</button></div> : null,
}));

useHealthToolLifecycle();

const DAY = '2026-10-12';
const EARLIER = '2026-04-10';

/** Synthetic records, each a different reach of the plan: urgent results, both medicine
 *  cascades, every screening group a sex and age opens, a minor, no birth date, a lab eGFR. */
const RECORDS: Record<string, () => Promise<void>> = {
  'urgent results, both cascades, a supplement': async () => {
    await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1968, birthMonth: 6, unitSystem: 'si' },
      [['weight', 95], ['waist', 104], ['systolic_bp', 158], ['diastolic_bp', 98], ['hba1c', 44], ['ldl', 4.1], ['creatinine', 92]], [], EARLIER);
    for (const [metric, value] of [['weight', 92], ['waist', 101], ['systolic_bp', 162], ['diastolic_bp', 101], ['hba1c', 50], ['ldl', 4.4],
      ['apob', 1.25], ['total_cholesterol', 6.6], ['hdl', 1.0], ['triglycerides', 2.3], ['lpa', 140], ['creatinine', 98]] as const) {
      await addMeasurement(metric, value, DAY, getShownErase());
    }
    await saveMedication('statin', 'atorvastatin', 20, undefined, getShownErase());
    await saveSupplement('magnesium', 'Magnesium', 300, 'mg', undefined, undefined, getShownErase());
    await saveScreening('colorectal_method', 'fit_annual', getShownErase());
    await saveScreening('prostate_discussion', 'not_yet', getShownErase());
  },
  'a woman of 52 with her screenings answered': async () => {
    await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1974, birthMonth: 3, unitSystem: 'si' }, [['weight', 70], ['ldl', 2.8]], [], DAY);
    await saveScreening('breast_frequency', 'biennial', getShownErase());
    await saveScreening('cervical_method', 'hpv_every_5yr', getShownErase());
    await saveScreening('colorectal_method', 'not_yet_started', getShownErase());
    await saveScreening('endometrial_abnormal_bleeding', 'yes_need_to_report', getShownErase());
  },
  'a man of 66 who will screen, PSA 6.5, a former smoker': async () => {
    await seedGuest({ sex: 'male', heightCm: 180, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['weight', 85], ['psa', 6.5]], [], DAY);
    await saveScreening('prostate_discussion', 'will_screen', getShownErase());
    await saveScreening('lung_smoking_history', 'former_smoker', getShownErase());
    await saveScreening('lung_pack_years', '30', getShownErase());
  },
  'a known minor': async () => {
    await seedGuest({ sex: 'female', heightCm: 150, birthYear: new Date().getFullYear() - 12, birthMonth: 1, unitSystem: 'si' }, [['weight', 45], ['ldl', 4.9]], [], DAY);
  },
  'no birth date, a blood test': async () => {
    await seedGuest({ sex: 'male', heightCm: 175, unitSystem: 'si' }, [['weight', 115], ['waist', 115], ['ldl', 4.9]], [], DAY);
  },
  'a low lab eGFR': async () => {
    await seedGuest({ sex: 'female', heightCm: 165, birthYear: 1950, birthMonth: 1, unitSystem: 'si' }, [['weight', 70], ['creatinine', 140]], [], DAY);
    await seedOpenLabValues([{ metricName: 'eGFR', value: 38, unit: 'mL/min/1.73m²', recordedAt: `${DAY}T00:00:00.000Z` }]);
  },
};

async function show(record: () => Promise<void>): Promise<RenderResult> {
  await record();
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.mh-sections')).not.toBeNull());
  expect(view.container.querySelector('.suggestion-title')).toBeTruthy();
  return view;
}

const topics = (view: RenderResult) => [...view.container.querySelectorAll<HTMLElement>('.mh-topic')].map(t => t.dataset.topic);
const rowNamed = (view: RenderResult, scope: string, label: string) =>
  [...view.container.querySelectorAll(`${scope} .md-row`)].find(r => r.querySelector('.md-row-label')?.textContent === label) as HTMLElement | undefined;

export { DAY, RECORDS, show, topics, rowNamed };
