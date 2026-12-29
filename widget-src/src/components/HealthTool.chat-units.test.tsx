// @vitest-environment jsdom
/**
 * US-15 AC111: the chat on the tool page is sent the units its rows show, and
 * a row's unit switched just now counts for the next question.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import { buildRecordChatContextJson, type ChatContextPayload } from '@roadmap/health-core/chat-context';
import type { LpaUnit } from '@roadmap/health-core/units';
import { showTables, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { addMeasurement, flushRoadmapStore, getShownErase, initRoadmapStore, saveChangedMeasurements, setLpaUnit } from '../lib/roadmap-data';
import { saveUnitPreference } from '../lib/storage';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (original) => ({ ...(await original<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
const seen = vi.hoisted(() => ({ chat: null as null | (() => ChatContextPayload | null) }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: ({ guestInputs }: { guestInputs: () => ChatContextPayload | null }) => { seen.chat = guestInputs; return null; } }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle();
afterEach(() => { seen.chat = null; });

const asked = () => {
  const { latestValues, units } = JSON.parse(buildRecordChatContextJson(seen.chat!()!)!);
  return Object.fromEntries(Object.keys(latestValues).map((key) => [key, `${latestValues[key]} ${units[key]}`]));
};

async function open(lpaUnit?: LpaUnit) {
  await initRoadmapStore(new LocalStorageAdapter());
  saveUnitPreference('conventional');
  await saveChangedMeasurements({ sex: 'female', heightCm: 165, birthYear: 1970, birthMonth: 1, unitSystem: 'conventional' }, {}, getShownErase());
  for (const [metric, value] of [['weight', 77.1108], ['ldl', 3.5945], ['lpa', 95]] as const) await addMeasurement(metric, value, '2026-08-01', getShownErase());
  if (lpaUnit) setLpaUnit(lpaUnit, getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool />);
  await waitFor(() => expect(seen.chat?.()?.ldlC).toBeDefined());
  return view;
}

describe('US-15 AC111: the tool page\'s chat', () => {
  it('US units: pounds and mg/dL, and Lp(a) in the unit its row shows', async () => {
    await open();
    expect(asked()).toEqual({ weight: '170 lbs', ldlC: '139 mg/dL', lpa: '38.0 mg/dL' });
  });

  it('Lp(a) kept in nmol/L, and LDL switched to mmol/L on its row, reach the next question', async () => {
    const view = await open('nmol/L');
    showTables(view.container);
    const chip = [...view.container.querySelectorAll('.bt-cell-name')]
      .find((n) => n.querySelector('.bt-name-label')?.textContent?.startsWith('LDL'))!.querySelector<HTMLElement>('button.bt-unit-chip')!;
    fireEvent.click(chip);
    await waitFor(() => expect(chip.textContent).toBe('mmol/L'));
    expect(asked()).toEqual({ weight: '170 lbs', ldlC: '3.6 mmol/L', lpa: '95 nmol/L' });
  });
});
