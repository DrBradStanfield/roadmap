// @vitest-environment jsdom
/**
 * US-30 AC11 on the page: HealthTool builds the medicine questions with health-core's planForms, and its
 * `unitFor` reads the field's unit chip, else the page's units. The module is wrapped so each call's
 * questions are recorded; with the ApoB chip switched to mg/dL, the cholesterol section's target sentence
 * reads mg/dL. US-30 AC13: the page draws each medicine section's intro from those same forms; the wrapper
 * tags every intro it builds, so a section that composed its own sentence would draw it untagged.
 * The whole HealthTool renders over the real RoadmapStore on jsdom's localStorage; synthetic data only.
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, waitFor } from '@testing-library/react';
import type { PlanForms, PlanFormsInput } from '@roadmap/health-core/plan-forms';
import { MEDICATION_TEXT } from '@roadmap/health-core/medication-form';
import { openAboutYou, seedGuest, showTables, useHealthToolLifecycle } from '../testing/health-tool-harness';

const built = vi.hoisted(() => [] as PlanForms[]);
vi.mock('@roadmap/health-core/plan-forms', async (importOriginal) => {
  const real = await importOriginal<typeof import('@roadmap/health-core/plan-forms')>();
  return { ...real, planForms: (input: PlanFormsInput) => {
    const forms = real.planForms(input);
    const tagged = { ...forms, medications: forms.medications.map((s) => ({ ...s, intro: `${s.intro} [forms]` })) };
    built.push(tagged);
    return tagged;
  } };
});
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle();

/** The cholesterol section's intro in the last questions HealthTool built, once it has one. */
async function lipidIntro(chips: Record<string, string> | null): Promise<string> {
  built.length = 0;
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1965, birthMonth: 1, unitSystem: 'si' }, [['apob', 1.4]]);
  if (chips) localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify(chips));
  const view = render(<HealthTool />);
  const intro = await waitFor(() => {
    const section = built.at(-1)?.medications.find((s) => s.id === 'lipid-medications');
    expect(section?.intro).toBeTruthy();
    return section!.intro;
  });
  view.unmount();
  return intro;
}

describe("HealthTool's medicine questions read the field's unit chip (US-30 AC11)", () => {
  it('the page units with no chip: the ApoB target in g/L', async () => {
    const intro = await lipidIntro(null);
    expect(intro).toContain('g/L');
    expect(intro).not.toContain('mg/dL');
  });

  it('the ApoB chip switched to mg/dL: the target in mg/dL', async () => {
    expect(await lipidIntro({ apoB: 'conventional' })).toContain('mg/dL');
  });
});

describe('the page draws the cholesterol intro from the forms HealthTool builds (US-30 AC13)', () => {
  it('flipping the ApoB chip changes the drawn sentence in the same render, and it is always the forms\' sentence', async () => {
    await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1965, birthMonth: 1, unitSystem: 'si' }, [['apob', 1.4]]);
    const view = render(<HealthTool />);
    const lipidSection = () => [...view.container.querySelectorAll('section')].find((s) => s.querySelector('h4')?.textContent === MEDICATION_TEXT.lipidTitle);
    const drawnIntro = () => lipidSection()?.querySelector('.health-section-desc')?.textContent ?? '';
    const builtIntro = () => built.at(-1)!.medications.find((s) => s.id === 'lipid-medications')!.intro;
    const chip = await waitFor(() => {
      showTables(view.container);
      const name = [...view.container.querySelectorAll('.bt-cell-name')].find((n) => n.querySelector('.bt-name-label')?.textContent === 'ApoB');
      const button = name?.querySelector<HTMLElement>('button.bt-unit-chip');
      expect(button).toBeTruthy();
      expect(drawnIntro()).toContain('g/L');
      return button!;
    });
    expect(drawnIntro()).toBe(builtIntro());
    expect(drawnIntro()).not.toContain('mg/dL');
    fireEvent.click(chip); // act flushes the toggle's render; nothing awaited before the read
    expect(chip.textContent).toBe('mg/dL');
    expect(drawnIntro()).toContain('mg/dL');
    expect(drawnIntro()).toBe(builtIntro());
    view.unmount();
  });
});

it("a refused height: the cholesterol section still draws, flat, with the forms' neutral intro (US-30 AC13)", async () => {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1965, birthMonth: 1, unitSystem: 'si' }, [['apob', 1.4]]);
  const view = render(<HealthTool />);
  const drawnIntro = () => [...view.container.querySelectorAll('section')].find((s) => s.querySelector('h4')?.textContent === MEDICATION_TEXT.lipidTitle)
    ?.querySelector('.health-section-desc')?.textContent;
  await waitFor(() => expect(drawnIntro()).toContain('g/L')); // the cascade's sentence, with a plan
  openAboutYou(view.container);
  fireEvent.change(view.container.querySelector<HTMLInputElement>('#heightCm')!, { target: { value: '30' } });
  await waitFor(() => expect(drawnIntro()).toBe(`${MEDICATION_TEXT.lipidNeutral} [forms]`));
  view.unmount();
});
