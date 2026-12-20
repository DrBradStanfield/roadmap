// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { buildChatContextJson } from '@roadmap/health-core/chat-context';
import { localDay } from '@roadmap/health-core/merge';
import { loadGuestInputs } from '../lib/storage';
import { addMeasurement, flushRoadmapStore, saveScreening, getShownErase } from '../lib/roadmap-data';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { seedOpenMeasurements } from '../testing/seed-record';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../lib/server-api')>()),
  trackProductEvent: vi.fn(),
}));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';
import { openRecordSheet } from '../testing/record-sheet';

useHealthToolLifecycle();

/** A man born 1960, height on record, one saved HbA1c, who said he will have PSA screening. */
async function plan(answers: Array<[string, string]>, psa?: [number, string], ...more: Array<[number, string]>) {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1960, birthMonth: 1, unitSystem: 'si' }, [['hba1c', 40]]);
  await saveScreening('prostate_discussion', 'will_screen', getShownErase());
  for (const [k, v] of answers) await saveScreening(k, v, getShownErase());
  for (const [value, day] of psa ? [psa, ...more] : []) {
    // A day after today reaches the record only from another writer (US-03 AC18), so the fixture seeds it.
    if (day > TODAY) seedOpenMeasurements([{ metricType: 'psa', value, recordedAt: day }]);
    else expect((await addMeasurement('psa', value, day, getShownErase())).status).toBe('inserted');
  }
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(view.container.querySelector('.suggestion-title')).not.toBeNull());
  return view;
}

// Dated today, so the card reads "up to date" whatever day the suite runs.
const TODAY = localDay(new Date());
describe('AC29 prostate screening', () => {
  it.each([3.1, 4, 6.5])('keeps the saved PSA %s in its sheet without a result card', async value => {
    const view = await plan([], [value, TODAY]);
    const sheet = openRecordSheet(view, /prostate/i);
    expect(sheet.getByLabelText('PSA test date')).toBeTruthy();
    expect(view.container.querySelector('dialog')?.textContent).toContain('ng/mL');
    expect(view.container.textContent).not.toContain('Elevated PSA');
    expect(view.container.querySelector('dialog')?.textContent).toContain(value.toFixed(1));
  });

  it('the blog and embed chats (the mirror) read the same usable PSA: a newer one dated after today never hides the 6.5 (Codex re-check R1)', async () => {
    const view = await plan([], [6.5, TODAY], [3.0, '2099-01-01']);
    expect(view.container.textContent).not.toContain('Elevated PSA');
    const context = JSON.parse(buildChatContextJson(loadGuestInputs())!);
    expect(context.currentSuggestions.map((s: { id: string }) => s.id)).toContain('screening-prostate-elevated');
    // The snapshot the model reads names the same PSA as the card (Codex re-check R1).
    expect(context.latestValues.psa).toBe('6.5');
    view.unmount();
  });
});

