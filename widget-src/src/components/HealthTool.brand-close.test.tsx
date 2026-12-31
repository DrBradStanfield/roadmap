// @vitest-environment jsdom
/** US-06 AC13b: a brand typed in "Which one?" is saved by the closing step when the tab closes. */
import { act, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { flushRoadmapStore, getShownErase, saveSupplement } from '../lib/roadmap-data';
import { seedGuest, settle, useHealthToolLifecycle } from '../testing/health-tool-harness';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('../lib/server-api', async original => ({ ...await original<typeof import('../lib/server-api')>(), trackProductEvent: vi.fn() }));
vi.mock('../lib/chat-api', () => ({ listConversations: () => Promise.resolve(null), getChatGate: () => null }));
vi.mock('./ChatEmbed', () => ({ ChatEmbed: () => null }));
vi.mock('./ChatSection', () => ({ ChatSection: () => null }));
vi.mock('./UploadModal', () => ({ UploadModal: () => null }));
import { HealthTool } from './HealthTool';

useHealthToolLifecycle();
afterEach(() => { Reflect.deleteProperty(document, 'visibilityState'); });

const close = (event: string) => () => { window.dispatchEvent(new Event(event)); };
const hide = () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Creatine as this browser holds it now, with no further wait. */
const creatine = () => (JSON.parse(localStorage.getItem('health_roadmap_file_v2')!) as RoadmapFile).supplements
  .filter(s => s.supplementKey === 'creatine' && s.status === 'active').map(s => [s.supplementName, s.doseValue]);

/** The page with creatine ticked and the focus in its brand box, holding `text`. */
async function typed(text: string, saved = 'Creatine') {
  await seedGuest({ sex: 'male', heightCm: 178, birthYear: 1970, birthMonth: 1 }, [['weight', 80]]);
  await saveSupplement('creatine', saved, 5, 'g', undefined, undefined, getShownErase());
  await flushRoadmapStore();
  const view = render(<HealthTool/>);
  await waitFor(() => expect(view.container.querySelector('.supplement-which input')).not.toBeNull());
  const box = view.container.querySelector<HTMLInputElement>('.supplement-which input')!;
  act(() => box.focus());
  fireEvent.change(box, { target: { value: text } });
  return box;
}

it.each<[string, Array<() => void>]>([
  ['pagehide', [close('pagehide')]],
  ['beforeunload', [close('beforeunload')]],
  ['both, as a browser sends them', [close('beforeunload'), close('pagehide')]],
  ['a hide, then a close', [hide, close('pagehide')]],
])('saves the brand at once on %s', async (_, events) => {
  await typed('  Invented Brand ');
  act(() => events.forEach(send => send()));
  expect(creatine()).toEqual([['Invented Brand', 5]]);
  await settle(500);
  expect(creatine()).toEqual([['Invented Brand', 5]]);
});

it('a box closed with no brand in it changes nothing', async () => {
  await typed('Invented Brand');
  fireEvent.change(document.activeElement!, { target: { value: ' ' } });
  const before = localStorage.getItem('health_roadmap_file_v2');
  act(close('pagehide'));
  expect(creatine()).toEqual([['Creatine', 5]]);
  expect(localStorage.getItem('health_roadmap_file_v2')).toBe(before);
});

it('emptying the box over a saved brand puts the plain name back on a close', async () => {
  await typed('', 'Invented Brand');
  expect(creatine()).toEqual([['Invented Brand', 5]]);
  act(close('pagehide'));
  expect(creatine()).toEqual([['Creatine', 5]]);
});

it('hiding the tab leaves the brand in the box', async () => {
  const box = await typed('Invented Br');
  act(hide);
  expect([document.activeElement === box, box.value, creatine()]).toEqual([true, 'Invented Br', [['Creatine', 5]]]);
});
