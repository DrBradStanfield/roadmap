// @vitest-environment jsdom
/** US-04 AC5e: the opened panel is said once the picked day rests, and closing it leaves the focus on the test's date header. */
import { MOVE_TYPED, FROM, TO, day, file, helpers, matrix, wait } from './MoveTestPanel.test-helpers';
import { act, fireEvent, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createCoreRow } from '@roadmap/health-core/blood-tests';

const QUESTION = "Move the blood test from 12 Mar '24 to 21 Feb '24? 3 values move.";
const focus = (el: HTMLElement) => act(() => el.focus());
let watching: MutationObserver | null = null;
afterEach(() => watching?.disconnect());

/** The page with the focus in FROM's date box, and every text its status line has held. */
function opened(onMove?: Parameters<typeof matrix>[0], scope?: string) {
  const page = matrix(onMove);
  fireEvent.click(page.view.container.querySelector('.alr-group-header')!);
  const at = scope ? { ...page, ...helpers(page.view.container, scope) } : page;
  const said: string[] = [];
  const note = () => { const text = at.status()?.trim(); if (text && text !== said[said.length - 1]) said.push(text); };
  watching = new MutationObserver(note);
  watching.observe(page.view.container, { childList: true, subtree: true, characterData: true });
  const box = at.header(FROM).querySelector('input')!;
  focus(box);
  return { ...at, box, said, cancel: () => within(at.panel()!).getByRole('button', { name: 'Cancel' }) };
}

it('says the question once, after the day has rested, and leaves the focus in the date box', async () => {
  const { said, box, view } = opened();
  // A turning wheel or a typed year sends days on the way.
  for (const to of ['2024-02-19', '2024-02-20', TO]) { fireEvent.change(box, { target: { value: to } }); await wait(799); }
  expect(said).toEqual([]);
  await wait(1000);
  expect(said).toEqual([QUESTION]);
  expect(document.activeElement).toBe(box);
  // The panel shows the question already, so the line is out of sight while it is open.
  expect(view.container.querySelector('.bt-move-status')!.classList).toContain('hr-sr-only');
});

it('says why a day is refused, and takes no focus that is on the page itself', async () => {
  const { pick, said, box } = opened();
  act(() => box.blur());
  pick(FROM, '2026-12-01');
  await wait(1000);
  expect(document.activeElement).toBe(document.body);
  expect(said).toEqual(['That day has not happened yet.']);
});

it('a quick Move says only where the test went, in sight', async () => {
  let land = (_: unknown) => {};
  const { pick, moveButton, said, view } = opened(vi.fn(() => new Promise(resolve => { land = resolve; })));
  pick(FROM, TO);
  fireEvent.click(moveButton());
  await wait(2000);
  expect(said).toEqual([]);
  land({ status: 'ok' });
  await wait(2000);
  expect(said).toEqual(["Moved to 21 Feb '24."]);
  expect(view.container.querySelector('.bt-move-status')!.classList).not.toContain('hr-sr-only');
});

it.each(['.bt-timeline:not(.alr-matrix)', '.alr-matrix'])('Cancel puts the focus on the date header it was opened from (%s)', async scope => {
  const { pick, cancel, header, status, view } = opened(undefined, scope);
  pick(FROM, TO);
  await wait(1000);
  focus(cancel());
  fireEvent.click(cancel());
  await wait(1000);
  expect(document.activeElement).toBe(header(FROM));
  expect(view.container.querySelector(scope)!.contains(document.activeElement)).toBe(true);
  expect(status()!.trim()).toBe('');
});

it('Cancel leaves a focus that is somewhere else', () => {
  const { pick, cancel, box } = opened();
  pick(FROM, TO);
  fireEvent.click(cancel());
  expect(document.activeElement).toBe(box);
});

it('a header held by typed text is off, so the message line takes the focus', async () => {
  const { pick, moveButton, view, header, status } = opened();
  pick(FROM, TO);
  fireEvent.change(view.container.querySelectorAll<HTMLInputElement>('[data-metric="apob"] .bt-cell-backfill input')[1], { target: { value: '0.9' } });
  focus(moveButton());
  fireEvent.click(moveButton());
  await wait(0);
  expect(header(FROM).disabled).toBe(true);
  expect([document.activeElement?.className, status()]).toEqual(['bt-move-status', MOVE_TYPED]);
});

it('a test found changed puts the focus on the day it is still on, though the other day has a test too', async () => {
  file.labValues.push(createCoreRow({ id: 'hdlT', metric: 'hdl', value: 1.2, recordedAt: day(TO), createdAt: day(TO) }));
  const { pick, moveButton, header } = opened(vi.fn().mockResolvedValue({ status: 'changed' }));
  pick(FROM, TO);
  focus(moveButton());
  fireEvent.click(moveButton());
  await wait(0);
  expect(document.activeElement).toBe(header(FROM));
});
