// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { seedGuest, useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../lib/server-api')>()), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

import { HealthTool } from './HealthTool';

useHealthToolLifecycle();

describe('AC29 field units on the shared record', () => {
  it.each([['si', 'g/L'], ['conventional', 'mg/dL']])('ApoB in %s units leaves the medicine list plain', async (chip, unit) => {
    await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1965, birthMonth: 1, unitSystem: 'si' }, [['apob', 1.4]]);
    if (chip !== 'si') localStorage.setItem('health_roadmap_unit_overrides', JSON.stringify({ apoB: chip }));
    const view = render(<HealthTool />);
    await waitFor(() => expect(view.container.querySelector('[data-topic="cholesterol"] .md-row')?.textContent).toContain(unit));
    const rows = view.container.querySelectorAll('[data-topic="cholesterol"] .mh-record-row');
    expect(rows).toHaveLength(4);
    expect(rows[0].textContent).toBe('StatinAdd');
  });
});
