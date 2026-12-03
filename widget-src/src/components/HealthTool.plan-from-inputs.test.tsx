// @vitest-environment jsdom
/**
 * US-30 AC10 on the page: HealthTool plans through health-core's planFromInputs and draws what it returns.
 * The module is wrapped: each call is recorded, and its results lose "Elevated PSA". A saved PSA of 6.5
 * would give that card, so its absence on the page proves the page drew planFromInputs's results, not its own.
 * The whole HealthTool renders over the real RoadmapStore on jsdom's localStorage; synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { localDay } from '@roadmap/health-core/merge';
import type { PlanFromInputs } from '@roadmap/health-core/plan-from-inputs';
import { addMeasurement, flushRoadmapStore, saveScreening, getShownErase } from '../lib/roadmap-data';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { planTitles } from '../testing/plan-on-page';

const calls = vi.hoisted(() => [] as unknown[]);
vi.mock('@roadmap/health-core/plan-from-inputs', async (importOriginal) => {
  const real = await importOriginal<typeof import('@roadmap/health-core/plan-from-inputs')>();
  return {
    ...real,
    planFromInputs: (input: PlanFromInputs) => {
      calls.push(input);
      const plan = real.planFromInputs(input);
      return plan.results ? { ...plan, results: { ...plan.results, suggestions: plan.results.suggestions.filter((s) => s.title !== 'Elevated PSA') } } : plan;
    },
  };
});
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle();

describe('HealthTool draws the plan planFromInputs returns (US-30 AC10)', () => {
  it('passes the saved PSA, the pressure days and the units, and draws the results it gets back', async () => {
    const today = localDay(new Date());
    await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['hba1c', 40]]);
    await saveScreening('prostate_discussion', 'will_screen', getShownErase());
    expect((await addMeasurement('psa', 6.5, today, getShownErase())).status).toBe('inserted');
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('.suggestion-title')).not.toBeNull());
    const last = calls.at(-1) as PlanFromInputs;
    expect(last.psaRows.some((r) => r.metricType === 'psa' && r.value === 6.5)).toBe(true);
    expect(last).toMatchObject({ unitSystem: 'si', unitOverrides: {}, pressureDays: { systolicBp: today, diastolicBp: today } });
    expect(last.inputs.heightCm).toBe(178);
    // The real plan holds "Elevated PSA" (HealthTool.psa-plan.test.tsx); the page draws the wrapped one.
    expect(planTitles(view.container)).not.toContain('Elevated PSA');
    expect(planTitles(view.container).length).toBeGreaterThan(0);
    view.unmount();
  });
});
