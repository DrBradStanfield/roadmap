// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { localDay } from '@roadmap/health-core/merge';
import { addMeasurement, flushRoadmapStore, saveScreening, getShownErase } from '../lib/roadmap-data';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { planTitles } from '../testing/plan-on-page';

import * as data from '../lib/roadmap-data';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle();

describe('HealthTool reads the shared screen (AC29)', () => {
  it('passes the draft and units to the screen and shows general cards alongside a saved PSA', async () => {
    const calls = vi.spyOn(data, 'recordScreen');
    const today = localDay(new Date());
    await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['hba1c', 40]]);
    await saveScreening('prostate_discussion', 'will_screen', getShownErase());
    expect((await addMeasurement('psa', 6.5, today, getShownErase())).status).toBe('inserted');
    await flushRoadmapStore();
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('.suggestion-title')).not.toBeNull());
    expect(calls).toHaveBeenCalledWith(expect.any(Date), { lpaUnit: 'nmol/L' }, expect.objectContaining({
      inputs: expect.objectContaining({ heightCm: 178, unitSystem: 'si' }),
      medications: expect.any(Array), screenings: expect.any(Array),
    }));
    calls.mockRestore();
    expect(planTitles(view.container)).not.toContain('Elevated PSA');
    expect(planTitles(view.container).length).toBeGreaterThan(0);
    view.unmount();
  });
});
