// @vitest-environment jsdom
/**
 * US-02 AC15: a keystroke in a profile field draws the page once, and the
 * hidden blood-test grid, whose props the keystroke leaves alone, is not drawn
 * again. The whole widget renders over a real RoadmapStore on localStorage,
 * past the plan's 3 s settle, so a reworded card glows as in use.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, fireEvent } from '@testing-library/react';
import { useHealthToolLifecycle, openAboutYou, seedGuest, wait } from '../testing/health-tool-harness';
import { addMeasurement, getShownErase, flushRoadmapStore } from '../lib/roadmap-data';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
// My health's section list draws once per draw of the page below the form; the hook runs once per render of the blood-test grid.
const drawn = vi.hoisted(() => ({ page: 0, bloodGrid: 0 }));
vi.mock('./SectionNav', async (importOriginal) => {
  const real = await importOriginal<typeof import('./SectionNav')>();
  return { ...real, SectionNav: (props: Parameters<typeof real.SectionNav>[0]) => { drawn.page++; return real.SectionNav(props); } };
});
vi.mock('../lib/useBloodDraftUnits', async (importOriginal) => {
  const real = await importOriginal<typeof import('../lib/useBloodDraftUnits')>();
  return { ...real, useBloodDraftUnits: (...args: Parameters<typeof real.useBloodDraftUnits>) => { drawn.bloodGrid++; return real.useBloodDraftUnits(...args); } };
});

import { HealthTool } from './HealthTool';

useHealthToolLifecycle({ fakeTimers: true });
beforeEach(async () => {
  drawn.page = 0; drawn.bloodGrid = 0;
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 5, unitSystem: 'si' },
    [['weight', 82], ['waist', 96], ['systolic_bp', 132], ['diastolic_bp', 84]]);
  for (const [metric, value] of [['ldl', 3.4], ['hdl', 1.2], ['total_cholesterol', 5.6], ['triglycerides', 1.8], ['hba1c', 40], ['creatinine', 88]] as const) {
    await addMeasurement(metric, value, '2026-08-01', getShownErase());
  }
  await flushRoadmapStore();
});

/** Four height keystrokes past the settle: how often the page below the form and the blood-test grid drew, per keystroke. */
async function typeHeights(): Promise<{ page: number; bloodGrid: number }> {
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.about-row, #heightCm, button[aria-label="Settings"]')).toBeTruthy());
  await wait(3100); // past the plan's settle, so a reworded card glows
  openAboutYou(view.container);
  const field = () => view.container.querySelector<HTMLInputElement>('#heightCm')!;
  expect(field()).toBeTruthy();
  const keys = ['179', '180', '181', '182'];
  const before = { page: drawn.page, bloodGrid: drawn.bloodGrid };
  for (const value of keys) fireEvent.change(field(), { target: { value } });
  expect(field().value).toBe('182');
  expect(drawn.page).toBeGreaterThan(0); // the section list is on screen to count
  expect(drawn.bloodGrid).toBeGreaterThan(0); // and the grid, hidden under the rows
  return { page: (drawn.page - before.page) / keys.length, bloodGrid: (drawn.bloodGrid - before.bloodGrid) / keys.length };
}

describe('US-02 AC15: a profile keystroke draws the page once', () => {
  it('the page below the form draws once per height keystroke', async () => {
    expect((await typeHeights()).page).toBe(1);
  });

  it('the hidden blood-test grid, its props unchanged by the keystroke, is not drawn again', async () => {
    expect((await typeHeights()).bloodGrid).toBe(0);
  });
});
