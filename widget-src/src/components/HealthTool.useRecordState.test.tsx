// @vitest-environment jsdom
import { useLayoutEffect } from 'react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getShownErase, initRoadmapStore, saveMedication, saveScreening, saveSupplement } from '../lib/roadmap-data';
import { LocalStorageAdapter } from '../storage/local-storage-adapter';
import { stopLiveRefresh, trackLiveRefresh, useHealthToolLifecycle } from '../testing/health-tool-harness';
import { seedOpenDocuments } from '../testing/seed-record';
import { HealthTool } from './HealthTool';

vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));

useHealthToolLifecycle();
beforeEach(() => { trackLiveRefresh(); });
afterEach(stopLiveRefresh);

it.each([
  ['no rows', null, false],
  ['a medication', () => saveMedication('glp1', 'semaglutide_injection', 1, 'mg', getShownErase()), true],
  ['a screening', () => saveScreening('dexa_screening', 'not_yet_started', getShownErase()), true],
  ['a supplement', () => saveSupplement('magnesium', 'Magnesium', 200, 'mg', undefined, undefined, getShownErase()), true],
  ['a document', () => seedOpenDocuments([{
    documentType: 'clinic_letter', title: 'Clinic letter', documentDate: '2026-09-01',
    contentMd: 'A letter.', metadata: {}, sourceFileName: 'letter.pdf',
  }]), true],
] as const)('US-62 AC13: the first commit reflects a record with only %s', async (_, seed, fullForm) => {
  await initRoadmapStore(new LocalStorageAdapter());
  await seed?.();
  const commits: boolean[] = [];
  function Page() {
    // Observe the form before the first read effect can fill the lists.
    useLayoutEffect(() => { commits.push(!!document.querySelector('.bt-timeline-title')); }, []);
    return <HealthTool />;
  }
  render(<Page />);
  expect(commits[0]).toBe(fullForm);
});
