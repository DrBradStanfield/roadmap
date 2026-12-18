// @vitest-environment jsdom
/**
 * US-15 AC17f: the chat keeps hearing other tabs after a leave that does not
 * happen, and hears them again after the back-forward cache shows the page
 * again. Before, the channel closed on `beforeunload` and the chat's one
 * subscription stayed on the closed channel, so this tab went deaf to other
 * tabs (AC17c, AC17d) until a reload, while it still sent to them.
 * Node's BroadcastChannel stands in for the browser's; synthetic messages only.
 */
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const NAME = 'hr_chat_sync';
const fromOther = { instanceId: 'other-tab', type: 'thread-new', payload: {}, ts: 1 } as const;
const fromHere = { instanceId: 'this-tab', type: 'thread-new', payload: {}, ts: 2 } as const;
const settle = () => new Promise((r) => setTimeout(r, 50));
const opened: BroadcastChannel[] = [];

/** Another tab on the same channel, recording what it hears. */
function otherTab() {
  const ch = new BroadcastChannel(NAME);
  opened.push(ch);
  const heard: unknown[] = [];
  ch.onmessage = (e) => heard.push(e.data);
  return { post: () => ch.postMessage(fromOther), heard };
}

/** chat-sync keeps one channel per page, so each case loads it fresh. */
async function freshSync() {
  vi.resetModules();
  return import('./chat-sync');
}

const pageTransition = (type: 'pagehide' | 'pageshow', persisted: boolean) =>
  window.dispatchEvent(Object.assign(new Event(type), { persisted }));

afterEach(() => {
  opened.splice(0).forEach((c) => c.close());
  pageTransition('pagehide', false); // closes this page's channel so the worker can exit
});

describe('US-15 AC17f: cross-tab chat sync after a leave that does not happen', () => {
  it('a cancelled leave (beforeunload, then the page stays) keeps the chat hearing other tabs', async () => {
    const { subscribeSync, postSync } = await freshSync();
    const heard: unknown[] = [];
    subscribeSync((m) => heard.push(m));
    window.dispatchEvent(new Event('beforeunload'));
    const other = otherTab();
    other.post();
    postSync(fromHere);
    await settle();
    // This page's own post reaches its chats too since US-15 AC97 (each chat ignores its own instanceId).
    expect(heard).toHaveLength(2);
    expect(heard).toEqual(expect.arrayContaining([fromOther, fromHere]));
    expect(other.heard).toEqual([fromHere]);
  });

  it('a page in the back-forward cache hears nothing, and hears other tabs again once shown', async () => {
    const { subscribeSync } = await freshSync();
    const first: unknown[] = [];
    const second: unknown[] = [];
    subscribeSync((m) => first.push(m));
    subscribeSync((m) => second.push(m));
    const other = otherTab();
    window.dispatchEvent(new Event('beforeunload')); // a browser leaving for another page sends both
    pageTransition('pagehide', true);
    other.post();
    await settle();
    expect(first).toEqual([]);
    pageTransition('pageshow', true);
    other.post();
    await settle();
    expect(first).toEqual([fromOther]);
    expect(second).toEqual([fromOther]);
  });

  it('US-15 AC97: a post this page makes just before it goes reaches none of its own chats', async () => {
    const { subscribeSync, postSync } = await freshSync();
    const heard: unknown[] = [];
    subscribeSync((m) => heard.push(m));
    postSync(fromHere);
    pageTransition('pagehide', true);
    await settle();
    expect(heard).toEqual([]);
  });

  it('after the page is shown again, this tab still reaches other tabs', async () => {
    const { subscribeSync, postSync } = await freshSync();
    subscribeSync(() => {});
    const other = otherTab();
    pageTransition('pagehide', true);
    pageTransition('pageshow', true);
    postSync(fromHere);
    await settle();
    expect(other.heard).toEqual([fromHere]);
  });

  it('a chat that unsubscribes, before the page goes, while it is away or after it is shown again, hears nothing more', async () => {
    const { subscribeSync } = await freshSync();
    const leftBefore: unknown[] = [];
    const leftAway: unknown[] = [];
    const leftAfter: unknown[] = [];
    const stays: unknown[] = [];
    subscribeSync((m) => stays.push(m));
    subscribeSync((m) => leftBefore.push(m))();
    const leaveAway = subscribeSync((m) => leftAway.push(m));
    const leaveAfter = subscribeSync((m) => leftAfter.push(m));
    pageTransition('pagehide', true);
    expect(() => leaveAway()).not.toThrow();
    pageTransition('pageshow', true);
    leaveAfter();
    const other = otherTab();
    other.post();
    await settle();
    expect(stays).toEqual([fromOther]);
    expect(leftBefore).toEqual([]);
    expect(leftAway).toEqual([]);
    expect(leftAfter).toEqual([]);
  });

  it('a chat that subscribes after the page is shown again hears other tabs', async () => {
    const { subscribeSync } = await freshSync();
    subscribeSync(() => {});
    pageTransition('pagehide', true);
    pageTransition('pageshow', true);
    const heard: unknown[] = [];
    subscribeSync((m) => heard.push(m));
    const other = otherTab();
    other.post();
    await settle();
    expect(heard).toEqual([fromOther]);
  });
});

// The box's text, as typed here or put back after a failed send (US-15 AC57), shows in the other tabs.
describe('US-15 AC57: the text in this tab\'s chat box reaches other tabs', () => {
  it('the latest text arrives once its frame runs, and so does the next keystroke\'s', async () => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
    onTestFinished(() => { vi.unstubAllGlobals(); });
    const { postInputSync } = await freshSync();
    const other = otherTab();
    postInputSync('this-tab', { text: 'h', cut: false, erase: '' });
    postInputSync('this-tab', { text: 'he', cut: false, erase: '' });
    await settle();
    expect(other.heard.at(-1)).toMatchObject({ instanceId: 'this-tab', type: 'input', payload: { text: 'he' } });
    postInputSync('this-tab', { text: 'hel', cut: false, erase: '' });
    await settle();
    expect(other.heard.at(-1)).toMatchObject({ instanceId: 'this-tab', type: 'input', payload: { text: 'hel' } });
  });
});

it('US-09 AC80 delivers only the current generation across tabs', async () => {
  const key = 'health_roadmap_log_off_id';
  onTestFinished(() => { localStorage.removeItem(key); });
  localStorage.setItem(key, 'first');
  const first = await freshSync();
  localStorage.setItem(key, 'second');
  const current = await freshSync();
  const heard: unknown[] = [];
  current.subscribeSync(m => heard.push(m.instanceId));
  first.postSync(fromOther);
  (await freshSync()).postSync(fromHere);
  await settle();
  expect(heard).toEqual(['this-tab']);
});
