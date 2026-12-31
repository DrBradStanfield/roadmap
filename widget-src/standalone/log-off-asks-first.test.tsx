// @vitest-environment jsdom
/** US-09 AC89: "Log off" asks unless a fresh read of the cloud shows it holds everything this browser holds. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { ANOTHER_ACCOUNT, backendOf, button, click, CLOUDS, freshBrowser, inCloud, NAME, openPage, putAway, record, reload, says, server, settle, type Cloud } from './log-off.test-helpers';

vi.mock('../src/lib/sentry', () => ({ Sentry: { captureException: vi.fn(), captureMessage: vi.fn() }, initSentry: vi.fn() }));
vi.mock('../src/lib/server-api', async (original) => ({ ...(await original<object>()), trackProductEvent: vi.fn() }));
vi.mock('./reminders', () => ({ remindersSupported: () => false, clearAutoEnrolBlock: vi.fn() }));
vi.mock('./reminders-control', () => ({ RemindersControl: () => null }));

beforeEach(freshBrowser);
afterEach(putAway);

const RECORD_KEY = 'health_roadmap_file_v2';
const changes = (cloud: Cloud) => `We couldn't confirm that ${NAME[backendOf(cloud)]} has all your changes. If you log off now, any changes held only in this browser will be removed.`;
const erase = (cloud: Cloud) => `We couldn't confirm that your erase reached ${NAME[backendOf(cloud)]}. If you log off now, your old record may still be there.`;
type Page = Awaited<ReturnType<typeof openPage>>;
const otherTab = (file: object) => { localStorage.setItem(RECORD_KEY, JSON.stringify(file)); localStorage.setItem(`${RECORD_KEY}_rev`, '1-other'); };
const erasing = async (page: Page) => { await act(async () => { await page.data.deleteUserData(); }); page.data.markEraseShown(page.data.getEraseIdentity()); };
const chatting = async (page: Page, assistantMessageId: string, conversationId = 'c1') => {
  const history = await page.access.getChatHistory();
  await history!.recordExchange({ conversationId, isNew: true, userText: 'q', assistantText: 'a', assistantMessageId }).catch(() => undefined);
};
const stamped = (lamport: number) => ({ ...record(80), profile: { heightCm: 170, fieldStamps: { heightCm: { lamport, updatedAt: '2026-12-01T10:00:00.000Z' } }, updatedAt: '2026-12-01T10:00:00.000Z', lamport } });

/** What happens first, what the question says, and a wait when the cloud never answers. */
const ASKS: Array<[name: string, before: (page: Page) => Promise<unknown> | void, words: Array<typeof changes>, wait?: number]> = [
  ['offline, nothing typed', () => { server.mode = 'offline'; }, [changes]],
  ['a full cloud refuses a change', async (page) => { server.mode = 'full'; await page.type(91); }, [changes]],
  ['a silent cloud', async (page) => { server.mode = 'silent'; await page.type(91); }, [changes], 10_000],
  ['a refused sign-in', () => { server.mode = 'refused'; }, [changes]],
  ['a file that cannot be read', () => { server.put('health-roadmap.json', '{"cut'); }, [changes]],
  ['a newer app wrote the file, and this page read it', async (page) => { server.put('health-roadmap.json', JSON.stringify({ ...record(80), schemaVersion: 99 })); await page.type(91); await page.data.flushRoadmapStore().catch(() => undefined); }, [changes]],
  ['another writer dropped a saved row', async (page) => { await page.type(91); await page.data.flushRoadmapStore(); server.put('health-roadmap.json', JSON.stringify(record(80))); }, [changes]],
  ['another tab left an unsent change here', () => otherTab(record(80, 92)), [changes]],
  ['another tab left a copy that cannot be read', () => localStorage.setItem(RECORD_KEY, '{"cut'), [changes]],
  ['a refused erase', async (page) => { server.mode = 'full'; await erasing(page); }, [erase]],
  ['a refused erase, then a change', async (page) => { server.mode = 'full'; await erasing(page); await page.type(91); }, [erase, changes]],
  ['a refused erase, then offline', async (page) => { server.mode = 'full'; await erasing(page); server.mode = 'offline'; }, [erase, changes]],
  ['an erase refused before it began, still offline', async (page) => { server.mode = 'offline'; await erasing(page); }, [changes]],
  ['an erase with no answer yet', (page) => { server.mode = 'silent'; void page.data.deleteUserData(); }, [erase, changes]],
  ['a refused chat reply', async (page) => { server.mode = 'full'; await chatting(page, 'a1'); }, [changes]],
  ['a chat from before the cloud was connected', () => localStorage.setItem(`${RECORD_KEY}:chat-history.json`, JSON.stringify({ conversations: [{ id: 'c0', messages: [] }] })), [changes]],
  ['a file kept only in this browser', () => localStorage.setItem('health_roadmap_doc_v2:d1', '"x"'), [changes]],
  ['a later stamp here on a value the cloud holds', () => { server.put('health-roadmap.json', JSON.stringify(stamped(1))); otherTab(stamped(2)); }, [changes]],
  ['a chat that could not be opened', async (page) => { server.mode = 'offline'; await page.access.getChatHistory().catch(() => null); server.mode = 'ok'; }, [changes]],
  ['the record is erased and the chat is not', async (page) => { await chatting(page, 'a1'); server.mode = 'chat full'; await erasing(page); }, [erase]],
  ['the record is erased and the chat is not, then a reply is refused', async (page) => { await chatting(page, 'a1'); server.mode = 'chat full'; await erasing(page); await chatting(page, 'a2', 'c2'); }, [erase, changes]],
  ['the record is erased and the chat is not, then offline', async (page) => { await chatting(page, 'a1'); server.mode = 'chat full'; await erasing(page); server.mode = 'offline'; }, [erase, changes]],
  ['one chat was deleted and the cloud refused it', async (page) => { await chatting(page, 'a1'); server.mode = 'chat full'; await (await page.access.getChatHistory())!.deleteConversation('c1').catch(() => undefined); }, [changes]],
  ['a second reply in a saved chat is refused', async (page) => { await chatting(page, 'a1'); server.mode = 'full'; await chatting(page, 'a2'); }, [changes]],
];

describe.each(CLOUDS)('US-09 AC89 on %s', (cloud) => {
  it.each(ASKS)('asks: %s', async (_name, before, words, wait = 0) => {
    const page = await openPage(cloud);
    await before(page);
    const kept = { ...localStorage };
    await page.logOff();
    if (wait) {
      expect(document.querySelector('dialog [role="status"]')!.textContent).toBe('Checking that your changes are saved…');
      await settle(wait / 2);
      await click('Log off'); // a second press does not start the wait again
      await settle(wait / 2);
    }
    expect(says()).toEqual(words.map((sentence) => sentence(cloud)));
    expect(document.activeElement).toBe(button('Stay'));
    expect(document.getElementById(button('Stay')!.getAttribute('aria-describedby')!)!.textContent).toBe(says().join(''));
    server.mode = 'ok'; // a late save lands, and logs nobody off
    await settle(60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem('health_roadmap_backend')).toBe(backendOf(cloud));
    expect(inCloud()).not.toContain('92'); // this tab never sends another tab's copy
    if (kept[RECORD_KEY]) expect(localStorage.getItem(RECORD_KEY)).not.toBeNull(); // and nothing here is cleared
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
    expect(localStorage.getItem('health_roadmap_backend')).toBeNull();
  });

  it('logs off with no question once the cloud shows it holds a change and an erase, and a newer record there', async () => {
    const page = await openPage(cloud);
    await erasing(page);
    await page.type(91);
    await chatting(page, 'a1');
    await page.data.flushRoadmapStore();
    const newer = JSON.parse(server.files.get('health-roadmap.json')!.text);
    server.put('health-roadmap.json', JSON.stringify({ ...newer, measurements: [...newer.measurements, ...record(93).measurements] }));
    await page.type(94); // still on its save timer
    await page.logOff();
    await settle();
    expect(says()).toEqual([]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(inCloud()).toBe('91+93+94');
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
  });
});

const BACKENDS = CLOUDS.slice(0, 4);
describe.each(BACKENDS)('US-09 AC89: this page is on %s, and another tab has moved this browser', (cloud) => {
  const moves = BACKENDS.flatMap((to) => [[to, 'before the press'], [to, 'during the read']] as const);
  it.each(moves)('to %s %s: asks (the same cloud: another account of it)', async (to, when) => {
    const page = await openPage(cloud);
    const move = () => Object.assign(localStorage, to === cloud ? ANOTHER_ACCOUNT[backendOf(cloud)] : { health_roadmap_backend: to });
    const [real, asked] = [fetch, [] as string[]];
    let moved = false;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      if (!/longpoll|list_folder|\/changes/.test(String(args[0]))) asked.push(String(args[0])); // not the page's own watch for changes
      const answer = await real(...args);
      if (when === 'during the read' && !moved) { moved = true; move(); }
      return answer;
    });
    if (when === 'before the press') { await page.type(91); move(); } // the edit still waits on its save timer
    await page.logOff();
    await settle();
    expect(says()).toEqual([changes(cloud)]);
    expect(reload).not.toHaveBeenCalled();
    if (when === 'before the press') expect([asked, inCloud()]).toEqual([[], '80']); // nothing is saved or read
    else expect(moved).toBe(true);
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('health_roadmap_backend')).toBeNull();
  });
});

describe('US-09 AC89: a press decides, never a late answer', () => {
  const asking = async () => { const page = await openPage('dropbox'); server.mode = 'offline'; await page.type(91); await page.logOff(); return page; };

  /** From here the cloud answers only when told to. */
  const holdAnswers = () => {
    let answer!: () => void;
    const real = fetch;
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => { await new Promise<void>((done) => { answer = done; }); return real(...args); });
    return () => { vi.stubGlobal('fetch', real); answer(); };
  };

  it.each(['Stay', '← Back', '×'])('%s ends the attempt before a good answer comes, and in the question', async (leave) => {
    const page = await openPage('dropbox');
    if (leave !== 'Stay') {
      const answer = holdAnswers();
      await page.logOff();
      await click(leave);
      answer();
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(button('Log off anyway')).toBeUndefined();
      if (leave === '← Back') await click('×');
    }
    server.mode = 'offline';
    await page.logOff();
    await click(leave);
    expect(button('Log off anyway')).toBeUndefined();
    if (leave !== '← Back') expect(document.activeElement).toBe(button('opener'));
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([['the page is left and shown again', () => window.dispatchEvent(new Event('pagehide'))],
    ['another tab logs off', () => localStorage.setItem('health_roadmap_log_off_id', 'other')],
    ['another tab logs off over an unsent change', () => { otherTab(record(80, 92)); localStorage.setItem('health_roadmap_log_off_id', 'other'); }]])('%s during the check: nothing is logged off', async (_name, meanwhile) => {
    const page = await openPage('dropbox');
    const answer = holdAnswers();
    await page.logOff();
    meanwhile();
    answer();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    expect(button('Log off')!.getAttribute('aria-disabled')).toBe('false');
  });

  it('asks when this browser refuses to say what it stores', async () => {
    const page = await openPage('dropbox');
    const [keys, blocked] = [Object.keys, () => { throw new DOMException('blocked', 'SecurityError'); }];
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked); // a browser that blocks storage refuses both
    vi.spyOn(Object, 'keys').mockImplementation((of: object) => (of === localStorage ? blocked() : keys(of)));
    await page.logOff();
    expect(says()).toEqual([changes('dropbox')]);
    expect(reload).not.toHaveBeenCalled();
  });

  it.each([['an edit still waits to save', false], ['a save has failed', true]])('sends no save while an erase is reading the cloud and %s', async (_name, failed) => {
    const page = await openPage('dropbox');
    if (failed) server.mode = 'full';
    await page.type(91);
    if (failed) await page.data.flushRoadmapStore().catch(() => undefined);
    server.mode = 'ok';
    const [real, uploads] = [fetch, [] as string[]];
    let held = false; // the erase's first request is never answered; every later one is
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) => {
      if (String(args[0]).endsWith('/upload')) uploads.push(String(args[0]));
      if (held) return real(...args);
      held = true;
      return new Promise(() => {});
    });
    void page.data.deleteUserData();
    await settle();
    expect(held).toBe(true);
    await page.logOff();
    await settle(60_000);
    expect(uploads).toEqual([]);
    expect(says()).toEqual([erase('dropbox'), changes('dropbox')]);
    reload.mockImplementation(() => page.data.flushRoadmapStoreSync()); // a real reload closes the page, and closing saves
    await click('Log off anyway');
    await settle(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect([uploads, inCloud()]).toEqual([[], '80']);
  });

  it('a double click on Log off never answers the question it opened', async () => {
    await asking();
    await click('Log off anyway', 2);
    expect(reload).not.toHaveBeenCalled();
    await click('Log off anyway');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('a wipe the browser refused is finished by the next press, with no question', async () => {
    await asking();
    const refuse = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new Error('refused'); });
    await click('Log off anyway');
    expect(document.querySelector('.hr-sync-error')!.textContent).toContain('please retry');
    refuse.mockRestore();
    await click('Log off');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(RECORD_KEY)).toBeNull();
  });
});
