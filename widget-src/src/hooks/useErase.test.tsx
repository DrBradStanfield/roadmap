// @vitest-environment jsdom
/**
 * US-16 AC2a, AC2c, AC2d: the erase the screen shows, and this tab's own
 * erase, through the erase machine (lib/erase-machine.ts). The page-level
 * journeys are in the HealthTool.*erase* tests; these check the hook's own
 * rules: what it dispatches, and what its doors do.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderHook, waitFor } from '@testing-library/react';

const store = vi.hoisted(() => ({
  identity: 'e1', shown: 'e1',
  next: null as null | (() => Promise<Record<string, unknown>>),
}));
vi.mock('../lib/roadmap-data', () => ({
  getEraseIdentity: () => store.identity,
  getShownErase: () => store.shown,
  askedUnder: () => store.shown,
  markEraseShown: (e: string) => { store.shown = e; },
  deleteUserData: () => store.next!(),
  getBackendKind: () => 'local',
}));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));

import { postSync } from '../lib/chat-sync';
vi.mock('../lib/chat-sync', () => ({ postSync: vi.fn(), generateInstanceId: () => 'tool' }));
import { useErase, type Erase } from './useErase';
import { eraseDone, ERASE_FAILED, WRITE_REFUSED } from '../lib/erase-copy';
import { trackProductEvent } from '../lib/server-api';
import { Sentry } from '../lib/sentry';
import { WRITES_STOPPED_CASES } from '../testing/writes-stopped-cases';

const id = (epoch: number) => JSON.stringify([epoch, `2026-11-0${epoch}T10:00:00.000Z`]);

let alerts: string[];
/** The alert and every door call, in order. */
let order: string[];
beforeEach(() => {
  store.identity = 'e1'; store.shown = 'e1'; store.next = null;
  alerts = [];
  order = [];
  vi.stubGlobal('alert', (m: string) => { alerts.push(m); order.push('alert'); });
  vi.stubGlobal('confirm', () => true);
});

function setup() {
  const doors = {
    clearDrafts: vi.fn(), forget: vi.fn(),
    reread: vi.fn((reason: string) => { order.push(`reread ${reason}`); }),
    shows: vi.fn(() => { order.push('shows'); }),
    spend: vi.fn(() => { order.push('spend'); }),
  };
  const hook = renderHook(() => useErase(doors));
  return { doors, result: hook.result };
}

describe('US-16 AC2a: the erase the screen shows', () => {
  it('a read of a new erase marks the store, updates shownErase and clears the drafts once per move', () => {
    const { doors, result } = setup();
    act(() => { result.current.store.dispatch({ type: 'read', identity: 'e1' }); }); // already shown: nothing
    expect(doors.clearDrafts).not.toHaveBeenCalled();
    act(() => { result.current.store.dispatch({ type: 'read', identity: 'e2' }); });
    expect(store.shown).toBe('e2');
    expect(result.current.shownErase).toBe('e2');
    expect(doors.clearDrafts).toHaveBeenCalledTimes(1);
  });

  it('US-16 AC2d: the store mark moves when the new tree commits, not when the read is dispatched', () => {
    const { result } = setup();
    store.identity = 'e2';
    let markAtAsk = '';
    act(() => { result.current.store.dispatch({ type: 'read', identity: 'e2' }); markAtAsk = store.shown; });
    expect(markAtAsk).toBe('e1'); // asked, not yet on screen: a save asked now keeps e1 and is refused
    expect(store.shown).toBe('e2'); // committed
  });

  it('eraseUnshown is true while the store holds an erase the screen does not show', () => {
    const { result } = setup();
    expect(result.current.eraseUnshown()).toBe(false);
    store.identity = 'e2';
    expect(result.current.eraseUnshown()).toBe(true);
  });

  it('H37: `loaded`, the saves\' gate, opens only when the first read shows, never when it fails', () => {
    const shown = setup();
    expect(shown.result.current.loaded).toBe(false); // pending: saves off
    act(() => { shown.result.current.store.dispatch({ type: 'loaded', shown: true }); });
    expect(shown.result.current.loaded).toBe(true);
    const failed = setup();
    act(() => { failed.result.current.store.dispatch({ type: 'loaded', shown: false }); });
    expect(failed.result.current.loaded).toBe(false); // L2: saves stay off
    act(() => { failed.result.current.store.dispatch({ type: 'loaded', shown: true }); });
    expect(failed.result.current.loaded).toBe(false); // the first read moves once
  });

  it('US-11 AC10 (H114): `firstReadFailed` holds only after the first read failed, never while pending or once shown', () => {
    const shown = setup();
    expect(shown.result.current.firstReadFailed).toBe(false); // pending
    act(() => { shown.result.current.store.dispatch({ type: 'loaded', shown: true }); });
    expect(shown.result.current.firstReadFailed).toBe(false);
    const failed = setup();
    act(() => { failed.result.current.store.dispatch({ type: 'loaded', shown: false }); });
    expect(failed.result.current.firstReadFailed).toBe(true);
    act(() => { failed.result.current.store.dispatch({ type: 'loaded', shown: true }); });
    expect(failed.result.current.firstReadFailed).toBe(true); // the first read moves once
  });

  it('a refused save is said once per erase it was asked under, and re-reads the record once', () => {
    const { doors, result } = setup();
    store.identity = 'e2'; // the store moved; the screen still shows e1
    act(() => result.current.writeRefused('e1'));
    act(() => result.current.writeRefused('e1'));
    expect(alerts).toEqual([WRITE_REFUSED]);
    expect(doors.reread.mock.calls).toEqual([['refused']]);
    // Asked of a record the screen has left: news for that erase, re-read without spending a landing.
    act(() => result.current.writeRefused('e0'));
    expect(alerts).toEqual([WRITE_REFUSED, WRITE_REFUSED]);
    expect(doors.reread.mock.calls).toEqual([['refused'], ['left']]);
  });

  it('F4c: a save that names no erase (the supplement stop) is taken as asked under the shown one', () => {
    const { doors, result } = setup();
    store.identity = 'e2';
    act(() => result.current.writeRefused());
    act(() => result.current.writeRefused('e1')); // the same erase: said already
    expect(alerts).toEqual([WRITE_REFUSED]);
    expect(doors.reread.mock.calls).toEqual([['refused']]);
  });

  it('Q3: a news refusal while another writer\'s erase is heard re-reads exactly once, through the machine', () => {
    const { doors, result } = setup();
    // The page wires these two (useRecordApply: its firstReadShown, its REMOTE_CHANGED listener); dispatched here as it does.
    act(() => { result.current.store.dispatch({ type: 'loaded', shown: true }); });
    store.identity = 'e2';
    act(() => { result.current.store.dispatch({ type: 'arrived', identity: 'e2' }); }); // its read fails: no event follows
    expect(doors.shows).toHaveBeenCalledTimes(1);
    act(() => result.current.writeRefused('e1'));
    expect(alerts).toEqual([WRITE_REFUSED]);
    expect(doors.shows).toHaveBeenCalledTimes(2); // one for the refusal: the machine's, not a second from the page
    expect(doors.reread).not.toHaveBeenCalled();
    // US-16 AC2g (H39): each read carries its id; only the latest one's failure makes the heard erase unreachable.
    expect(doors.shows.mock.calls).toEqual([[1], [2]]);
    act(() => { result.current.store.dispatch({ type: 'read-failed', id: 1 }); });
    expect(result.current.recordHidden).toBe(false);
    act(() => { result.current.store.dispatch({ type: 'read-failed', id: 2 }); });
    expect(result.current.recordHidden).toBe(true);
  });

  it('Fable Q3 (2b-3): a refusal says WRITE_REFUSED before its re-read starts, heard erase or not', () => {
    const { result } = setup();
    act(() => { result.current.store.dispatch({ type: 'loaded', shown: true }); });
    store.identity = 'e2';
    act(() => result.current.writeRefused('e1')); // nothing heard: the page's re-read
    expect(order).toEqual(['alert', 'reread refused']);
    order.length = 0;
    act(() => { result.current.store.dispatch({ type: 'arrived', identity: 'e2' }); }); // its read fails
    order.length = 0;
    act(() => result.current.writeRefused('e0')); // heard: the machine's re-read
    expect(order[0]).toBe('alert');
    expect(order[1]).toBe('shows');
  });

  it('Fable Q2(b) (2b-3): the machine\'s re-read for a refusal spends the answer mark, as a \'refused\' re-read does; one for a record the screen left does not', () => {
    const { doors, result } = setup();
    act(() => { result.current.store.dispatch({ type: 'loaded', shown: true }); });
    store.identity = 'e2';
    act(() => { result.current.store.dispatch({ type: 'arrived', identity: 'e2' }); }); // its read fails
    order.length = 0;
    act(() => result.current.writeRefused('e1')); // asked under the erase shown
    expect(order).toEqual(['alert', 'shows', 'spend']);
    act(() => result.current.writeRefused('e0')); // asked under an erase the screen has left
    expect(order).toEqual(['alert', 'shows', 'spend', 'alert', 'shows']);
    expect(doors.spend).toHaveBeenCalledTimes(1);
  });

  it('2b-3 R2: a repeat refusal (no news) while an erase is heard re-reads but leaves the answer mark unspent', () => {
    const { doors, result } = setup();
    act(() => { result.current.store.dispatch({ type: 'loaded', shown: true }); });
    store.identity = 'e2';
    act(() => { result.current.store.dispatch({ type: 'arrived', identity: 'e2' }); }); // its read fails
    act(() => result.current.writeRefused('e1')); // news: said, read, spent
    act(() => result.current.writeRefused('e1')); // a repeat: read only
    expect(doors.shows).toHaveBeenCalledTimes(3);
    expect(doors.spend).toHaveBeenCalledTimes(1);
  });

  it('Codex R1, outside act(): two erases read before one commit: only the one the screen shows counts', async () => {
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const wasAct = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const commits: string[] = [];
    let page!: ReturnType<typeof useErase>;
    const doors = { clearDrafts: () => {}, forget: () => {}, reread: () => {}, shows: () => {}, spend: () => {} };
    function Page() {
      page = useErase(doors);
      useLayoutEffect(() => { commits.push(page.shownErase); });
      return null;
    }
    const counts = () => vi.mocked(trackProductEvent).mock.calls.filter(([name]) => name === 'remote_change_applied').length;
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      root.render(<Page />);
      await waitFor(() => expect(commits).toEqual(['e1']));
      vi.mocked(trackProductEvent).mockClear();
      setTimeout(() => {
        page.store.dispatch({ type: 'loaded', shown: true });
        page.store.dispatch({ type: 'read', identity: id(1) }); // B
        page.store.dispatch({ type: 'read', identity: id(2) }); // C overtakes it before React commits
      }, 0);
      await waitFor(() => expect(commits[commits.length - 1]).toBe(id(2)));
      await new Promise(r => setTimeout(r, 20));
      expect(commits).not.toContain(id(1)); // B never reached the screen
      expect(counts()).toBe(1); // C only
    } finally {
      root.unmount();
      env.IS_REACT_ACT_ENVIRONMENT = wasAct;
    }
  });

  it('US-16 AC2d, outside act(): a record and its erase set in one async turn commit together, never the mark first', async () => {
    // React's real scheduling, as in the browser: no act() scope batching the renders for the test.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const wasAct = env.IS_REACT_ACT_ENVIRONMENT;
    env.IS_REACT_ACT_ENVIRONMENT = false;
    const commits: string[] = [];
    let page!: { setRecord: (r: string) => void; erase: ReturnType<typeof useErase> };
    const doors = { clearDrafts: () => {}, forget: () => {}, reread: () => {}, shows: () => {}, spend: () => {} };
    function Page() {
      const [record, setRecord] = useState('e1');
      const erase = useErase(doors);
      page = { setRecord, erase };
      // After useErase's own layout effect: the store's mark as this commit left it.
      useLayoutEffect(() => { commits.push(`record=${record} mark=${store.shown}`); });
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      root.render(<Page />);
      await waitFor(() => expect(commits).toEqual(['record=e1 mark=e1']));
      // As useRecordApply's apply does once its read lands: the record set, then the read dispatched.
      setTimeout(() => {
        page.setRecord('e2');
        page.erase.store.dispatch({ type: 'read', identity: 'e2' });
      }, 0);
      await waitFor(() => expect(commits[commits.length - 1]).toBe('record=e2 mark=e2'));
      // useSyncExternalStore here commits 'record=e1 mark=e2' between: a save asked then would land in the new record.
      // (The commit's own `committed` count re-renders once more at e2: repeats are folded.)
      expect(commits.filter((c, i) => c !== commits[i - 1])).toEqual(['record=e1 mark=e1', 'record=e2 mark=e2']);
    } finally {
      root.unmount();
      env.IS_REACT_ACT_ENVIRONMENT = wasAct;
    }
  });
});

describe('US-16 AC2a: this tab\'s erase', () => {
  it('locks while it writes, refusals then are no news, and on success it forgets the record, shows the new erase and says it is done', async () => {
    const { doors, result } = setup();
    let finish!: () => void;
    store.next = () => new Promise(r => { finish = () => { store.identity = 'e2'; r({ success: true, chat: 'erased' }); }; });
    let done!: ReturnType<Erase['eraseAll']>;
    act(() => { done = result.current.eraseAll(); });
    expect(result.current.erasing).toBe(true);
    act(() => result.current.writeRefused('e1'));
    expect(alerts).toEqual([]);
    await act(async () => { finish(); expect(await done).toBe('saved'); });
    expect(result.current.erasing).toBe(false);
    expect(doors.forget).toHaveBeenCalledTimes(1);
    expect(result.current.shownErase).toBe('e2');
    expect(store.shown).toBe('e2');
    expect(doors.clearDrafts).toHaveBeenCalledTimes(1);
    expect(alerts).toEqual([eraseDone('erased')]);
    // A refusal of a save asked before the erase is no news either.
    act(() => result.current.writeRefused('e1'));
    expect(alerts).toEqual([eraseDone('erased')]);
    expect(doors.reread).not.toHaveBeenCalled();
  });

  it('a re-read during the write shows nothing; the erase\'s end clears the drafts once and shows it (adversary R1)', async () => {
    const { doors, result } = setup();
    store.next = async () => {
      store.identity = 'e2';
      result.current.store.dispatch({ type: 'read', identity: 'e2' }); // the read loses to this tab's erase
      expect(doors.clearDrafts).not.toHaveBeenCalled();
      return { success: true, chat: 'erased' };
    };
    await act(async () => { await result.current.eraseAll(); });
    expect(doors.clearDrafts).toHaveBeenCalledTimes(1);
    expect(result.current.shownErase).toBe('e2');
  });

  it('F2: a failed write that still moved the erase forgets the record and shows it; one that moved nothing keeps it', async () => {
    const { doors, result } = setup();
    store.next = async () => ({ success: false });
    await act(async () => { expect(await result.current.eraseAll()).toBe('unchanged'); });
    expect(doors.forget).not.toHaveBeenCalled();
    expect(result.current.shownErase).toBe('e1');
    expect(alerts).toEqual([ERASE_FAILED]);
    store.next = async () => { store.identity = 'e2'; return { success: false, error: 'Not saved' }; };
    await act(async () => { expect(await result.current.eraseAll()).toBe('retained'); });
    expect(doors.forget).toHaveBeenCalledTimes(1);
    expect(result.current.shownErase).toBe('e2');
    expect(alerts).toEqual([ERASE_FAILED, 'Not saved']);
  });

  it.each([
    ['erased', 'Your health record was not deleted: the erase could not be saved. Your chat history was deleted. Try again.'],
    ['unreached', 'Your health record was not deleted: the erase could not be saved. Your chat history could not be reached just now. Try again.'],
    ['unread', 'Your health record was not deleted: the erase could not be saved. Your chat history could not be read, so any chats you saved are still in your cloud folder, in chat-history.json. Try again.'],
  ])('US-11 AC13 (leads S57a, S58): an erase put back after its chat step (%s) says the record was not deleted and what the chat step did', async (chat, words) => {
    const { doors, result } = setup();
    store.next = async () => ({ success: false, chat });
    await act(async () => { expect(await result.current.eraseAll()).toBe('unchanged'); });
    expect(doors.forget).not.toHaveBeenCalled();
    expect(alerts).toEqual([words]);
  });

  it('US-11 AC13: an erase that stopped with its own words after the chat step adds what the chat step did; one refused before it says its words alone', async () => {
    const { result } = setup();
    store.next = async () => { store.identity = 'e2'; return { success: false, error: 'Not saved.', chat: 'erased' }; };
    await act(async () => { await result.current.eraseAll(); });
    store.next = async () => ({ success: false, error: 'Already deleting your data.', chat: null });
    await act(async () => { await result.current.eraseAll(); });
    expect(alerts).toEqual(['Not saved. Your chat history was deleted.', 'Already deleting your data.']);
  });

  it('US-11 AC13: an erase that stands says what its chat step did, from the shared table', async () => {
    const { result } = setup();
    for (const chat of ['erased', 'unreached', 'unread'] as const) {
      store.next = async () => { store.identity = `e-${chat}`; return { success: true, chat }; };
      await act(async () => { await result.current.eraseAll(); });
    }
    expect(alerts.map(a => a.split('\n')[0])).toEqual([
      'Your health record and chat history are deleted.',
      'Your health record is deleted. Your chat history could not be reached, so it may still be in your cloud folder. Delete all your data again to finish.',
      'Your health record is deleted. Your chat history could not be read, so any chats you saved are still in your cloud folder, in chat-history.json.',
    ]);
  });

  it('US-16 AC2f: an erase whose write throws ends, unlocked, and says it failed', async () => {
    const { doors, result } = setup();
    const thrown = new Error('network');
    store.next = () => Promise.reject(thrown);
    vi.mocked(Sentry.captureException).mockClear();
    await act(async () => { expect(await result.current.eraseAll()).toBe('unchanged'); });
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    expect(Sentry.captureException).toHaveBeenCalledWith(new Error('Erase failed'), { tags: { area: 'erase', op: 'delete-all' } });
    expect(vi.mocked(Sentry.captureException).mock.calls[0][0]).not.toBe(thrown); // a fresh error: no provider text
    expect(result.current.erasing).toBe(false);
    expect(doors.forget).not.toHaveBeenCalled();
    expect(alerts).toEqual([ERASE_FAILED]);
  });

  it.each([
    ...WRITES_STOPPED_CASES,
    { name: 'any other throw', error: () => new Error('network'), reports: 1 },
  ])('US-09 AC2c, AC59, lead A19: an erase whose write throws $name reports $reports time(s) and says the same', async ({ error, reports }) => {
    const { doors, result } = setup();
    store.next = () => Promise.reject(error());
    vi.mocked(Sentry.captureException).mockClear();
    await act(async () => { expect(await result.current.eraseAll()).toBe('unchanged'); });
    expect(Sentry.captureException).toHaveBeenCalledTimes(reports);
    expect(result.current.erasing).toBe(false);
    expect(doors.forget).not.toHaveBeenCalled();
    expect(alerts).toEqual([ERASE_FAILED]);
  });

  it('US-16 AC2f: a second erase asked while one writes is refused, asks nothing and leaves the lock to the first', async () => {
    const { result } = setup();
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    let finish!: () => void;
    const next = vi.fn(() => new Promise<Record<string, unknown>>(r => { finish = () => { store.identity = 'e2'; r({ success: true, chat: 'erased' }); }; }));
    store.next = next;
    let first!: ReturnType<Erase['eraseAll']>;
    let second!: ReturnType<Erase['eraseAll']>;
    act(() => { first = result.current.eraseAll(); second = result.current.eraseAll(); });
    expect(next).toHaveBeenCalledTimes(1);
    expect(await second).toBe('unchanged');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(result.current.erasing).toBe(true); // the form stays refused (fieldset disabled={isDeleting})
    expect(alerts).toEqual([]);
    await act(async () => { finish(); expect(await first).toBe('saved'); });
    expect(result.current.erasing).toBe(false);
    expect(alerts).toEqual([eraseDone('erased')]);
  });

  it('a cancelled confirm erases nothing', async () => {
    vi.stubGlobal('confirm', () => false);
    store.next = vi.fn();
    const { result } = setup();
    await act(async () => { expect(await result.current.eraseAll()).toBe('unchanged'); });
    expect(store.next).not.toHaveBeenCalled();
    expect(result.current.erasing).toBe(false);
    expect(alerts).toEqual([]);
  });
});

it('US-11 AC21 — only a landed erase tells other tabs, even without a mounted tool chat', () => {
  vi.mocked(postSync).mockClear();
  const { result } = setup();
  expect(postSync).not.toHaveBeenCalled();
  act(() => { result.current.store.dispatch({ type: 'read', identity: 'e2' }); });
  expect(postSync).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    type: 'draft-erased', payload: { erase: 'e2' },
  }));
});

it('US-11 AC5 opens the retention disclosure before deletion and cancels safely', async () => {
  const proto = HTMLDialogElement.prototype;
  const close = Object.getOwnPropertyDescriptor(proto, 'close');
  proto.close = function () { this.open = false; };
  const original = Object.getOwnPropertyDescriptor(proto, 'showModal');
  proto.showModal = function () { this.open = true; };
  try {
    const { result } = setup();
    store.next = vi.fn();
    const pending = result.current.eraseAll();
    const box = document.querySelector('dialog[open]')!;
    expect(box).toBeTruthy();
    expect(box.querySelector('h2')?.textContent).toBe('Delete all your data?');
    expect(box.querySelector('p')?.textContent).toContain("This erases your health record and your chats, in this browser and in your connected cloud file. You can't undo it.");
    const details = box.querySelector('details')!;
    const summary = details.querySelector('summary')!;
    expect(summary.textContent).toBe('See what stays');
    expect(details.open).toBe(false);
    summary.click();
    expect(details.open).toBe(true);
    expect(details.textContent).toContain('imports/pending-*.json');
    box.dispatchEvent(new Event('cancel'));
    expect(await pending).toBe('unchanged');
    expect(store.next).not.toHaveBeenCalled();
    expect(box.isConnected).toBe(false);
  } finally {
    if (close) Object.defineProperty(proto, 'close', close);
    else Reflect.deleteProperty(proto, 'close');
    if (original) Object.defineProperty(proto, 'showModal', original);
    else Reflect.deleteProperty(proto, 'showModal');
  }
});
