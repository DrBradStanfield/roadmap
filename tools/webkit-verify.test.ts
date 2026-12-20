import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { spawnSync } from 'node:child_process';
import { BLOOD_TABLE, assertDesktopLayout, assertFocusRing, assertMatrixLayout, assertPhoneLayout, assertRows, assertTabBar, assertValuePage, probeFocusRing, scrollPastTop, settleTop, wheelDistance } from './webkit-verify.mjs';
import { probeDateCellRing, probeLabFocusRing } from './webkit-verify.mjs';
import { settleAfterBack } from './webkit-focus-probes.mjs';

describe('US-20: WebKit deployment gate', () => {
  const values = ['35', '36', '2.4'].map(text => ({ text, width: 72, height: 40, numberWidth: 20, numberHeight: 18, visible: true, boxSizing: 'border-box' }));
  const valid = { viewportWidth: 390, documentWidth: 390, scrollWidth: 360, innerWidth: 600, values };
  it('fails when the seeded matrix never renders', () => {
    expect(() => assertMatrixLayout({ error: 'matrix not rendered' })).toThrow('matrix not rendered');
  });
  it('fails for page overflow, missing data or incorrect displayed values', () => {
    for (const change of [{ documentWidth: 800 }, { values: [] }, { values: values.map(v => ({ ...v, text: '1' })) }]) {
      expect(() => assertMatrixLayout({ ...valid, ...change })).toThrow();
    }
  });
  it('rejects hidden/collapsed result cells or content-box, even with a visible header', () => {
    for (const change of [{ width: 0 }, { height: 0 }, { numberWidth: 0 }, { numberHeight: 0 }, { visible: false }, { boxSizing: 'content-box' }]) {
      expect(() => assertMatrixLayout({ ...valid, values: values.map(v => ({ ...v, ...change })) })).toThrow();
    }
  });
  it('accepts horizontal scrolling within the matrix', () => {
    expect(() => assertMatrixLayout(valid)).not.toThrow();
  });
  // Deploy 43375231468: since H71 (PR 1508) the vitals rows are a .bt-timeline drawn above
  // the blood table, so the gate read the vitals card and found no seeded blood results.
  it('reads the blood table, not the vitals card drawn above it', () => {
    const { document } = new JSDOM(`
      <div class="bt-timeline bt-vitals-card" id="vitals"></div>
      <div class="bt-timeline" id="blood"></div>`).window;
    expect(document.querySelector(BLOOD_TABLE)?.id).toBe('blood');
  });
  // H89: the seeded Ferritin draws the additional labs' .bt-timeline; the gate reads the blood table, whatever the order.
  it('reads the blood table, not the additional labs table', () => {
    const { document } = new JSDOM(`
      <div class="bt-timeline alr-matrix" id="labs"></div>
      <div class="bt-timeline" id="blood"></div>`).window;
    expect(document.querySelector(BLOOD_TABLE)?.id).toBe('blood');
  });
});

describe('US-20 AC6: WebKit tab bar gate', () => {
  const valid = {
    insideWidget: true, position: 'sticky', background: 'rgb(248, 248, 250)', backdropFilter: 'none', visible: true, top: 761, bottom: 812, viewportHeight: 812,
    oldPlanButton: false, tabs: ['My health', 'Chat', 'Account'], shownAfterChatTap: ['Chat'], chatCardBottom: 749, barTopOnChat: 761, chatViewportWidth: 390,
    shownAfterAccountTap: ['Account'], accountTitle: 'Account', accountTitleButtons: 0, accountSignInHeight: 44, accountSignInBackground: 'rgb(0, 109, 91)',
    accountSignInLabel: 'Keep my record in Dropbox or Google Drive', accountFirstPart: 'storage',
    chatAtSwitch: { barTop: 517, barBottom: 567, inputTop: 426, inputBottom: 457, viewportHeight: 568 },
    chatSecondLater: { barTop: 517, barBottom: 567, inputTop: 426, inputBottom: 457, viewportHeight: 568 },
  };
  it('accepts a sticky, opaque bar inside the widget, on screen, that switches panels', () => {
    expect(() => assertTabBar(valid)).not.toThrow();
  });
  it('fails for a bar outside the widget, fixed, see-through, off screen, the old plan button, or a wrong panel', () => {
    for (const change of [
      { insideWidget: false }, { position: 'fixed' }, { background: 'rgba(248, 248, 250, 0.94)' }, { background: 'rgba(0, 0, 0, 0)' },
      { backdropFilter: 'blur(12px)' }, { visible: false }, { bottom: 900 }, { top: -10 },
      { oldPlanButton: true }, { tabs: ['My data', 'My plan', 'Chat'] }, { tabs: ['My health', 'Chat'] }, { shownAfterChatTap: ['My health', 'Chat'] },
      { chatCardBottom: 766 },
      // US-62 AC34: the Account tab shows its panel alone, titled; a guest's one sign-in is the
      // storage card's filled 44px button, none on the title line (Brad 2026-11-09).
      { shownAfterAccountTap: ['My health', 'Account'] }, { accountTitle: null }, { accountTitleButtons: 1 },
      { accountSignInHeight: 0 }, { accountSignInHeight: 36 }, { accountSignInBackground: 'rgba(0, 0, 0, 0)' }, { accountSignInBackground: null },
      { accountSignInLabel: 'Where do you want to keep your health record?' }, { accountFirstPart: 'section-card' },
    ]) {
      expect(() => assertTabBar({ ...valid, ...change })).toThrow();
    }
  });
  // US-20 AC6: both off screen with the box still above the bar, which a relative check alone passes.
  it('fails a bar or message box off screen, at the switch or a second later', () => {
    const thrown = { barTop: -506, barBottom: -456, inputTop: -597, inputBottom: -566, viewportHeight: 568 };
    expect(() => assertTabBar({ ...valid, chatSecondLater: thrown })).toThrow('the tab bar is off screen a second after the switch (-506 to -456 of 568)');
    expect(() => assertTabBar({ ...valid, chatAtSwitch: thrown })).toThrow('at the switch');
    const later = (change: object) => ({ ...valid, chatSecondLater: { ...valid.chatSecondLater, ...change } });
    expect(() => assertTabBar(later({ barTop: 518, barBottom: 568 }))).not.toThrow();
    expect(() => assertTabBar(later({ barTop: 550, barBottom: 600 }))).toThrow('tab bar is off screen'); // part below the fold
    expect(() => assertTabBar(later({ barTop: 600, barBottom: 650 }))).toThrow('tab bar is off screen'); // wholly below it
    expect(() => assertTabBar(later({ inputTop: -10 }))).toThrow('message box is off screen');
    expect(() => assertTabBar(later({ inputBottom: 580 }))).toThrow('message box is off screen');
    expect(() => assertTabBar({ ...valid, chatSecondLater: undefined })).toThrow();
  });
  // US-62 AC29: at 390 wide the phone chat card ends 12px above the tab bar (styles.css, ceb48e70b).
  it('passes a 12px gap above the bar at 390, and fails a gap of 0 or 20', () => {
    expect(() => assertTabBar({ ...valid, chatCardBottom: 749, barTopOnChat: 761 })).not.toThrow();
    expect(() => assertTabBar({ ...valid, chatCardBottom: 761, barTopOnChat: 761 })).toThrow('12px');
    expect(() => assertTabBar({ ...valid, chatCardBottom: 741, barTopOnChat: 761 })).toThrow('12px');
  });
});

describe('US-62 AC8: WebKit rows gate', () => {
  const valid = {
    viewportWidth: 390, documentWidth: 390,
    rows: [{ label: 'HbA1c', value: '36 (35)', right: 380, height: 58 }, { label: 'LDL Cholesterol', value: '2.4', right: 380, height: 58 }],
  };
  it('passes the seeded rows, and fails an overflow, a lost previous value, a missing or off-screen row', () => {
    expect(() => assertRows(valid)).not.toThrow();
    expect(() => assertRows({ ...valid, documentWidth: 420 })).toThrow('overflows');
    expect(() => assertRows({ ...valid, rows: [{ ...valid.rows[0], value: '36' }] })).toThrow('previous');
    expect(() => assertRows({ ...valid, rows: valid.rows.slice(1) })).toThrow('missing');
    expect(() => assertRows({ ...valid, rows: [...valid.rows, { label: 'ApoB', value: null, right: 500, height: 58 }] })).toThrow('off screen');
  });
});

describe('US-62 AC16, AC27: WebKit desktop gate', () => {
  const valid = {
    viewportWidth: 1440, viewportHeight: 900, documentWidth: 1440, scrolled: 2000, wheels: 1, topicsTop: -1120,
    nav: { links: 9, position: 'sticky', topAfter: 24, right: 244, current: 1 }, topicsLeft: 284, pillsShown: false,
    select: { appearance: 'none', paddingRight: 36, backgroundImage: 'url("data:image/svg+xml,…")' }, unitSelect: { paddingRight: 20 },
    chatColumn: true, floatingChat: false, smallTargets: [] as string[], chatCardTop: 52, firstCardTop: 52,
  };
  it('passes a sticky section list beside the topics, one current, no pills, drawn chevrons', () => {
    expect(() => assertDesktopLayout(valid)).not.toThrow();
  });
  it('fails each regression', () => {
    for (const [change, message] of [
      [{ documentWidth: 1500 }, 'overflows'],
      [{ nav: null }, 'section list missing'],
      [{ nav: { ...valid.nav, position: 'static' } }, 'not sticky'],
      [{ scrolled: 0 }, 'did not scroll'],
      [{ topicsTop: 120 }, 'too little'],
      [{ nav: { ...valid.nav, topAfter: -400 } }, 'left the screen'],
      [{ nav: { ...valid.nav, current: 0 } }, 'one current'],
      [{ nav: { ...valid.nav, right: 300 } }, 'overlaps'],
      [{ pillsShown: true }, 'pills show'],
      [{ select: { ...valid.select, appearance: 'auto' } }, 'native arrow'],
      [{ select: { ...valid.select, paddingRight: 12 } }, 'no room'],
      [{ select: { ...valid.select, backgroundImage: 'none' } }, 'lost its chevron'],
      [{ unitSelect: { paddingRight: 36 } }, 'clips its text'],
      [{ floatingChat: true }, 'beside the chat column'],
      [{ smallTargets: ['Skin 40px'] }, '44px'],
      [{ chatCardTop: 48 }, 'chat card top'],
    ] as const) {
      expect(() => assertDesktopLayout({ ...valid, ...change })).toThrow(message);
    }
  });
  it('names what the page looked like before the wheel when it did not scroll', () => {
    const scrollState = { underMouse: 'div.cookie-banner', scroller: 'div.page-wrapper 900/900', overflow: 'hidden/hidden' };
    expect(() => assertDesktopLayout({ ...valid, scrolled: 0, scrollState })).toThrow('div.page-wrapper 900/900');
  });
});

// Deploy 2026-11-09 (run 42564390802): the live desktop check failed "did not scroll"
// twice, at 1440 and then 1200, though the page scrolls. One wheel and a fixed 400ms
// read 0 when the runner was still loading or still scrolling.
describe('US-62 AC16: the desktop scroll is measured once it has happened', () => {
  // A fake page: the topics' top moves toward its target at `speed` px per ms.
  // A wheel takes effect `lag` ms after it is sent.
  function fakePage({ speed = Infinity, scrolls = true, top = 880, lag = 0 } = {}) {
    const state = { top, target: 880, wheels: 0, lagLeft: Infinity, rests: [] as number[] };
    return {
      state,
      readTop: async () => Math.round(state.top),
      wheel: async () => { state.wheels += 1; if (scrolls) state.lagLeft = lag; },
      atRest: async () => { state.rests.push(Math.round(state.top)); },
      sleep: async (ms: number) => {
        if (state.lagLeft !== Infinity) { state.lagLeft -= ms; if (state.lagLeft < 0) { state.target = state.top - 2000; state.lagLeft = Infinity; } }
        const step = speed * ms;
        state.top = Math.abs(state.target - state.top) <= step ? state.target : state.top + Math.sign(state.target - state.top) * step;
      },
    };
  }
  it('measures a quick scroll after one wheel', async () => {
    const page = fakePage();
    expect(await wheelDistance(page)).toBe(2000);
    expect(page.state.wheels).toBe(1);
  });
  it('waits for a smooth scroll to finish, not a fixed 400ms', async () => {
    expect(await wheelDistance(fakePage({ speed: 1 }))).toBe(2000);
  });
  it('measures from where the page came to rest before the wheel', async () => {
    // Still settling from load (top 1200 heading to 880) when the check starts.
    expect(await wheelDistance(fakePage({ speed: 1, top: 1200 }))).toBe(2000);
  });
  it('waits for a scroll that starts late (a wheel taking effect after 1.5s)', async () => {
    expect(await wheelDistance(fakePage({ lag: 1500 }))).toBe(2000);
  });
  it('reads the page state at rest, just before the wheel', async () => {
    const page = fakePage({ speed: 1, top: 1200 });
    await wheelDistance(page);
    expect(page.state.rests).toEqual([880]);
  });
  it('reads 0 for a page that does not scroll, with one wheel and no retry, so the gate fails', async () => {
    const page = fakePage({ scrolls: false });
    expect(await wheelDistance(page)).toBe(0);
    expect(page.state.wheels).toBe(1);
  });
  it('settleTop returns the top once it holds still, or after 4s of movement', async () => {
    expect(await settleTop(fakePage({ speed: 1, top: 1200 }))).toBe(880);
    let t = 0;
    expect(await settleTop({ readTop: async () => t, sleep: async (ms: number) => { t += ms; } })).toBe(4000);
  });
});

// Deploy 2026-11-28 (run 46122005714) and 2026-11-30 (run 46317471533, attempt 1): the live
// desktop check failed "scrolled too little" (topics top 778 at 1200, 760 at 1440) and passed
// on a re-run. A good run rests at 898 and 880 and lands 2000px higher; these came to rest
// 120px up, so the one wheel's scroll stopped short. The gate now wheels until the topics pass
// the screen's top, a bounded number of times, and a page that cannot get there still fails.
describe('US-62 AC27: the sticky check scrolls until the topics pass the top', () => {
  const valid = {
    viewportWidth: 1440, viewportHeight: 900, documentWidth: 1440,
    nav: { links: 9, position: 'sticky', topAfter: 24, right: 244, current: 1 }, topicsLeft: 284, pillsShown: false,
    select: { appearance: 'none', paddingRight: 36, backgroundImage: 'url("data:image/svg+xml,…")' }, unitSelect: { paddingRight: 20 },
    chatColumn: true, floatingChat: false, smallTargets: [] as string[], chatCardTop: 52, firstCardTop: 52,
  };
  // A fake page whose wheel n moves the topics up moves[n] px (0 once the list runs out):
  // a short page, or a wheel cut short, moves less than the wheel asked for.
  function page(moves: number[]) {
    const state = { top: 880, wheels: 0, rests: [] as number[] };
    return {
      state,
      readTop: async () => state.top,
      wheel: async () => { state.top -= moves[state.wheels] ?? 0; state.wheels += 1; },
      atRest: async () => { state.rests.push(state.top); },
      // Yields, so a loop with no bound fails by timeout instead of hanging.
      sleep: async () => { await new Promise(setImmediate); },
    };
  }
  // A scroll that pauses: the wheel moves the topics 120px, they hold still `stall` ms
  // (past settleTop's 300ms), then the other 1880px arrive at once.
  function stallingPage(stall: number) {
    const state = { top: 880, wheels: 0, clock: 0, resumeAt: Infinity, rests: [] as number[] };
    return {
      state,
      readTop: async () => state.top,
      wheel: async () => { state.wheels += 1; state.top -= 120; state.resumeAt = state.clock + stall; },
      atRest: async () => { state.rests.push(state.top); },
      sleep: async (ms: number) => {
        await new Promise(setImmediate);
        state.clock += ms;
        if (state.clock >= state.resumeAt) { state.top -= 1880; state.resumeAt = Infinity; }
      },
    };
  }
  it('sends no second wheel when the first scroll pauses past 300ms and then resumes', async () => {
    const p = stallingPage(400);
    const { scrolled, wheels } = await scrollPastTop(p);
    expect(p.state.wheels).toBe(1);
    expect({ scrolled, wheels, top: p.state.top }).toEqual({ scrolled: 2000, wheels: 1, top: -1120 });
  });
  it('sends no second wheel when the pause lasts 800ms, past two settle windows', async () => {
    const p = stallingPage(800);
    const { scrolled, wheels } = await scrollPastTop(p);
    expect(p.state.wheels).toBe(1);
    expect({ scrolled, wheels, top: p.state.top }).toEqual({ scrolled: 2000, wheels: 1, top: -1120 });
  });
  it('wheels again when the topics land exactly on the top (0 has not passed it)', async () => {
    const { p, layout } = await gate([880, 2000]);
    expect(p.state.wheels).toBe(2);
    expect(layout).toMatchObject({ scrolled: 2880, topicsTop: -2000 });
  });
  async function gate(moves: number[]) {
    const p = page(moves);
    const { scrolled, wheels } = await scrollPastTop(p);
    return { p, layout: { ...valid, scrolled, wheels, topicsTop: await p.readTop() } };
  }
  it('passes a page ready at once with one wheel', async () => {
    const { p, layout } = await gate([2000]);
    expect(p.state.wheels).toBe(1);
    expect(layout).toMatchObject({ scrolled: 2000, wheels: 1, topicsTop: -1120 });
    expect(() => assertDesktopLayout(layout)).not.toThrow();
  });
  it('passes a page that grows late: the first wheel stops 120px in, the next goes past', async () => {
    const { p, layout } = await gate([120, 2000]);
    expect(p.state.wheels).toBe(2);
    expect(layout).toMatchObject({ scrolled: 2120, topicsTop: -1240 });
    expect(() => assertDesktopLayout(layout)).not.toThrow();
  });
  it('reads the page state once, at rest before the first wheel', async () => {
    const { p } = await gate([120, 2000]);
    expect(p.state.rests).toEqual([880]);
  });
  it('fails a page that never gets tall enough, after three wheels, with the same message', async () => {
    const { p, layout } = await gate([120]);
    expect(p.state.wheels).toBe(3);
    expect(() => assertDesktopLayout(layout)).toThrow('the page scrolled too little to test the sticky list (topics top 760');
    expect(() => assertDesktopLayout(layout)).toThrow('120px in 3 wheels');
  });
  it('fails a page that does not scroll at all, after three wheels', async () => {
    const { p, layout } = await gate([]);
    expect(p.state.wheels).toBe(3);
    expect(layout.scrolled).toBe(0);
    expect(() => assertDesktopLayout(layout)).toThrow('did not scroll');
  });
});

describe('US-62 AC14, AC17: WebKit phone gate', () => {
  const header = { height: 0, controls: 0 };
  it('passes one gap between sections, the pills on one row, 44px controls, no header row', () => {
    expect(() => assertPhoneLayout({ gaps: [16, 16, 16], pillRows: 1, smallTargets: [], header })).not.toThrow();
  });
  it('fails uneven gaps, missing sections, wrapped pills and a small control', () => {
    expect(() => assertPhoneLayout({ gaps: [8, 16], pillRows: 1, smallTargets: [], header })).toThrow('gaps differ');
    expect(() => assertPhoneLayout({ gaps: [16], pillRows: 1, smallTargets: [], header })).toThrow('missing');
    expect(() => assertPhoneLayout({ gaps: [16, 16], pillRows: 2, smallTargets: [], header })).toThrow('wrap');
    expect(() => assertPhoneLayout({ gaps: [16, 16], pillRows: 1, smallTargets: ['Dismiss 20px'], header })).toThrow('44px');
  });
  // US-62 AC28 (Brad 2026-11-06: "the login row ... takes up a whole row by itself"), then
  // AC34 (option A, Brad 2026-11-09): the row is gone; Sign in and Settings are in the Account tab.
  it('fails a header row on My health, or a control on its title line', () => {
    const gate = (h: Partial<typeof header>) => () => assertPhoneLayout({ gaps: [16, 16], pillRows: 1, smallTargets: [], header: { ...header, ...h } });
    expect(gate({ height: 44 })).toThrow('header row');
    expect(gate({ controls: 2 })).toThrow('title line');
  });
});

describe('US-62 AC29 (design re-check 2026-11-06): WebKit value page gate', () => {
  const valid = { headerBottom: 60, backTop: 72, tileFonts: [13, 13], wrappedLabels: [] as string[], baselines: [0, 1], dayFont: 13, valueFont: 16 };
  // US-79 AC29: on the record screen HbA1c's page draws no tile; the waist page draws Waist-to-height.
  const tileless = { ...valid, tileFonts: [] as number[] };
  it('passes a page clear of the header, 13px tile words on one line, values on their dates\' baseline', () => {
    expect(() => assertValuePage(valid)).not.toThrow();
    expect(() => assertValuePage(valid, { tiles: false })).not.toThrow();
  });
  it('passes a tile-less page (HbA1c\'s on the record screen) when no tile is asked for', () => {
    expect(() => assertValuePage(tileless, { tiles: false })).not.toThrow();
  });
  it('fails a page that should draw tiles and draws none: the tile check is never skipped by default', () => {
    expect(() => assertValuePage(tileless)).toThrow('the page shows no tiles');
    expect(() => assertValuePage(tileless, { tiles: true })).toThrow('the page shows no tiles');
  });
  it('fails each regression, on the tiled page and on the tile-less one', () => {
    for (const [change, message] of [
      [{ backTop: 40 }, 'under the theme'], [{ tileFonts: [11, 13] }, 'under 13px'], [{ wrappedLabels: ['Ideal Body Weight'] }, 'wrap'],
      [{ baselines: [0, 6] }, 'baseline'], [{ baselines: [] }, 'baseline'], [{ dayFont: 16 }, 'quieter'],
    ] as const) {
      expect(() => assertValuePage({ ...valid, ...change })).toThrow(message);
      expect(() => assertValuePage({ ...tileless, ...change }, { tiles: false })).toThrow(message);
    }
  });
});

describe('US-62 AC10b (H78): WebKit focus ring gate', () => {
  const teal = { active: true, outlineStyle: 'solid', outlineWidth: '2px', outlineColor: 'rgb(0, 124, 106)', outlineOffset: '-2px', boxShadow: 'none' };
  it('passes when the date box draws the Value box ring', () => {
    expect(() => assertFocusRing({ date: teal, value: teal })).not.toThrow();
  });
  it('fails on the live WebKit read before the fix: the theme\'s outline, style none', () => {
    const date = { ...teal, outlineStyle: 'none', outlineWidth: '3px', outlineColor: 'rgb(26, 26, 26)', outlineOffset: '0px' };
    expect(() => assertFocusRing({ date, value: teal })).toThrow('the date box shows no focus ring');
  });
  it('fails when focus never reached the date box, or its ring differs from the Value box', () => {
    expect(() => assertFocusRing({ date: { ...teal, active: false }, value: teal })).toThrow('did not reach the date box');
    expect(() => assertFocusRing({ date: { ...teal, outlineColor: 'rgb(26, 26, 26)' }, value: teal })).toThrow('differs from the Value box');
    expect(() => assertFocusRing({ date: teal, value: { ...teal, outlineStyle: 'none' } })).toThrow('the Value box shows no focus ring');
  });
  // H90: enforcing since Deploy run 43456092815 printed "focus rings verified" on all four devices.
  const fakePage = (date: object, value: object) => ({
    keyboard: { press: async () => {} },
    locator: (selector: string) => ({ first: () => ({
      focus: async () => {},
      evaluate: async () => (selector.includes('type="date"') ? date : value),
    }) }),
  });
  const noRing = { ...teal, outlineStyle: 'none', boxShadow: 'none' };
  it('H90: prints a pass with the date box reading', async () => {
    const log: string[] = [];
    await probeFocusRing(fakePage(teal, teal), 'desktop 1440', (line: string) => log.push(line));
    expect(log).toEqual([`desktop 1440: focus rings verified ${JSON.stringify(teal)}`]);
  });
  it('H90: a date box with no ring (outline none, no box-shadow) throws, and prints no pass', async () => {
    const log: string[] = [];
    await expect(probeFocusRing(fakePage(noRing, teal), 'desktop 1440', (line: string) => log.push(line)))
      .rejects.toThrow('the date box shows no focus ring on keyboard focus');
    expect(log).toEqual([]);
  });
  it('H90: the gate exits non-zero when the focus step throws at top level, as main() runs it', () => {
    const script = `import { probeFocusRing } from ${JSON.stringify(new URL('./webkit-verify.mjs', import.meta.url).href)};
      const teal = ${JSON.stringify(teal)};
      const page = { keyboard: { press: async () => {} }, locator: (s) => ({ first: () => ({ focus: async () => {},
        evaluate: async () => (s.includes('type="date"') ? ${JSON.stringify(noRing)} : teal) }) }) };
      await probeFocusRing(page, 'desktop 1440');`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('the date box shows no focus ring on keyboard focus');
  });
  // H100: webkit-verify.mjs run as itself, its 'playwright' swapped for a fake browser whose value page
  // passes and whose date box has no ring. inspect() must stop at the focus step and the run fail: a
  // try/catch round probeFocusRing would go on to press Back, which the fake prints.
  // webkit-verify.mjs run as itself, its 'playwright' swapped for a fake browser: each value page read
  // is the next of `valuePages`, and the date box draws `dateRing`.
  const fakeRun = (valuePages: object[], dateRing: object) => {
    const fake = `const say = (m) => process.stdout.write(m + '\\n');
      const results = ${JSON.stringify({
        collectRows: { viewportWidth: 390, documentWidth: 390, rows: [{ label: 'HbA1c', value: '36 (35)', right: 380, height: 58 }] },
        collectPhoneLayout: { gaps: [16, 16], pillRows: 1, smallTargets: [], header: { height: 0, controls: 0 } },
        topOf: 72,
      })};
      const valuePages = ${JSON.stringify(valuePages)};
      const read = (name) => name === 'collectValuePage' ? valuePages.shift() : results[name];
      const focus = (sel) => sel.includes('type="date"') ? ${JSON.stringify(dateRing)} : ${JSON.stringify(teal)};
      const locator = (sel) => { const l = {
        first: () => l, locator: () => l, waitFor: async () => {}, focus: async () => {},
        tap: async () => say('fake pressed ' + sel), click: async () => say('fake pressed ' + sel),
        evaluate: async (fn) => fn.name === 'collectFocus' ? focus(sel) : read(fn.name),
      }; return l; };
      const page = { locator, getByRole: (role, o) => locator(role + ' ' + o.name), evaluate: async (fn) => read(fn.name),
        keyboard: { press: async () => {} }, mouse: { move: async () => {}, wheel: async () => {} },
        waitForTimeout: async () => {}, waitForFunction: async () => {}, waitForLoadState: async () => {}, addInitScript: async () => {}, goto: async () => {}, screenshot: async () => {} };
      export const devices = { 'iPhone 13': {}, 'iPhone SE': {} };
      export const webkit = { launch: async () => ({ close: async () => {},
        newContext: async () => ({ route: async () => {}, newPage: async () => page, close: async () => {} }) }) };`;
    const dataUrl = (code: string) => `data:text/javascript,${encodeURIComponent(code)}`;
    const hooks = `export async function resolve(spec, ctx, next) {
      return spec === 'playwright' ? { url: ${JSON.stringify(dataUrl(fake))}, shortCircuit: true } : next(spec, ctx); }`;
    const loader = `import { register } from 'node:module'; register(${JSON.stringify(dataUrl(hooks))});`;
    return spawnSync(process.execPath, ['--import', dataUrl(loader), new URL('./webkit-verify.mjs', import.meta.url).pathname], { encoding: 'utf8' });
  };
  const hba1cPage = { headerBottom: 60, backTop: 72, tileFonts: [], wrappedLabels: [], baselines: [0], dayFont: 13, valueFont: 16 };
  it('H100: inspect() lets a focus-ring failure end the run before its next step, and the run exits non-zero', () => {
    const run = fakeRun([hba1cPage], noRing);
    expect(run.stdout).toContain('iPhone 13: value page verified'); // the fake reached the focus step
    expect(run.stdout).not.toContain('fake pressed .md-page .md-back');
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('the date box shows no focus ring on keyboard focus');
  });
  // US-79 AC29: HbA1c's page passes with no tile; the waist page, opened next from its row, must show
  // its tile. A run that skipped the tile check there would print the waist line and go on.
  it('inspect() passes HbA1c\'s tile-less page, then fails the run when the waist page draws no tile', () => {
    const run = fakeRun([hba1cPage, hba1cPage], teal);
    expect(run.stdout).toContain('iPhone 13: value page verified');
    expect(run.stdout).toContain('fake pressed .md-page .md-back'); // HbA1c's page closed, the next page opened
    expect(run.stdout).not.toContain('waist page and its tile verified');
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('the page shows no tiles');
  });
});

describe('H89 (US-62 AC10b): the lab focus ring probes, advisory until one production deploy', () => {
  const teal = { active: true, within: true, outlineStyle: 'solid', outlineWidth: '2px', outlineColor: 'rgb(0, 124, 106)', outlineOffset: '-2px', boxShadow: 'none' };
  // The live WebKit read before the fix: the date box's outline style none.
  const noRing = { ...teal, outlineStyle: 'none', outlineWidth: '3px', outlineColor: 'rgb(43, 48, 54)', outlineOffset: '0px' };
  const fake = (date: object, { formMissing = false } = {}) => {
    const taps: string[] = [];
    const loc = (sel: string): any => ({
      sel,
      first: () => loc(sel),
      locator: (sub: string) => loc(`${sel} ${sub}`),
      focus: async () => { if (formMissing && sel.includes('alr-add-value')) throw new Error('locator.focus: Timeout 5000ms exceeded.'); },
      // collectFocus's reading; any other read (the date cell's :focus-within) is true.
      evaluate: async (fn: { name: string }) => (fn.name !== 'collectFocus' ? true : sel.includes('date') ? date : teal),
      count: async () => (sel.includes('md-back') ? 1 : 0),
      waitFor: async () => {},
    });
    const page = { keyboard: { press: async () => {} }, locator: (sel: string) => loc(sel) };
    return { taps, page, tap: async (l: { sel: string }) => { taps.push(l.sel); } };
  };
  it('prints a pass with the lab date box reading, and goes back to My health', async () => {
    const { page, tap, taps } = fake(teal);
    const log: string[] = [];
    await probeLabFocusRing(page, 'iPhone 13', (line: string) => log.push(line), tap);
    expect(log).toEqual([`iPhone 13: ADVISORY lab focus rings verified ${JSON.stringify(teal)}`]);
    expect(taps).toEqual(['.md-row', '.md-page:not(.mh-settings) .alr-add-btn', '.md-page:not(.mh-settings) .md-back']);
  });
  it('a lab date box with no ring prints a failure and never throws, so the gate goes on', async () => {
    const { page, tap, taps } = fake(noRing);
    const log: string[] = [];
    await expect(probeLabFocusRing(page, 'iPhone SE', (line: string) => log.push(line), tap)).resolves.toBeUndefined();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatch(/^iPhone SE: ADVISORY lab focus ring failed: the date box shows no focus ring on keyboard focus/);
    expect(taps.at(-1)).toBe('.md-page:not(.mh-settings) .md-back');
  });
  it('a page that never shows the form prints a failure and still goes back', async () => {
    const { page, tap, taps } = fake(teal, { formMissing: true });
    const log: string[] = [];
    await probeLabFocusRing(page, 'desktop 1440', (line: string) => log.push(line), tap);
    expect(log).toEqual(['desktop 1440: ADVISORY lab focus ring failed: locator.focus: Timeout 5000ms exceeded.']);
    expect(taps.at(-1)).toBe('.md-page:not(.mh-settings) .md-back');
  });
  // US-20 AC6: after a Back the gate's next tap waits as a person's would; WebKit restores scroll late after a Back.
  it('settleAfterBack waits for the page to go and its history entry to be left, then 500ms', async () => {
    const steps: string[] = [];
    const page = {
      locator: (sel: string) => ({ waitFor: async (o: { state: string }) => { steps.push(`${sel} ${o.state}`); } }),
      waitForFunction: async (fn: () => boolean) => { steps.push(String(fn).includes('hrValuePage') ? 'entry left' : 'other'); },
      waitForTimeout: async (ms: number) => { steps.push(`wait ${ms}`); },
    };
    await settleAfterBack(page, 5000);
    expect(steps).toEqual(['.md-page:not(.mh-settings) detached', 'entry left', 'wait 500']);
  });
  it('the New date cell: a pass prints its reading, no ring prints a failure and never throws', async () => {
    const cell = { ...teal, active: false };
    const pass: string[] = [];
    await probeDateCellRing(fake(cell).page, 'desktop 1200', (line: string) => pass.push(line));
    expect(pass).toEqual([`desktop 1200: ADVISORY date cell ring verified ${JSON.stringify(cell)}`]);
    const fail: string[] = [];
    await expect(probeDateCellRing(fake({ ...noRing, active: false }).page, 'desktop 1200', (line: string) => fail.push(line))).resolves.toBeUndefined();
    expect(fail[0]).toMatch(/^desktop 1200: ADVISORY date cell ring failed: the New date cell shows no teal ring/);
  });
});


// Design review 2026-12-13 (US-20 AC9, US-62 AC11, AC58): the phone probes' checks. The probes are advisory until a
// deploy passes them; these hold what each check accepts and refuses.
import { assertChatInput, assertGridLanding, assertHitAreas, assertReadyHeading, assertSupplementControls, assertTabRing, collectHitAreas, probeFirstVisit } from './webkit-phone-probes.mjs';
describe('the phone probes (design review 2026-12-13)', () => {
  it('a press area under 44px either way fails; a missing control is skipped', () => {
    expect(() => assertHitAreas([{ selector: '.a', width: 46, height: 46 }, { selector: '.gone', missing: true }])).not.toThrow();
    expect(() => assertHitAreas([{ selector: '.a', width: 43, height: 46 }])).toThrow(/\.a 43x46/);
    expect(() => assertHitAreas([{ selector: '.a', width: 141, height: 23 }])).toThrow(/\.a 141x23/);
  });
  it('the hit area is read where a press lands, so a transparent area over a small link counts', () => {
    const { document } = new JSDOM('<p><a class="link">x</a></p>').window;
    const link = document.querySelector('.link')!;
    link.scrollIntoView = () => {};
    link.getBoundingClientRect = () => ({ left: 100, top: 100, width: 60, height: 20 }) as DOMRect;
    // A finger lands on the link within 22px of its centre (110), and 30px either side of 130.
    document.elementFromPoint = (x: number, y: number) => (Math.abs(y - 110) <= 22 && Math.abs(x - 130) <= 30 ? link : document.body);
    const area = (globalThis as { document?: Document }).document;
    (globalThis as { document?: Document }).document = document;
    try {
      expect(collectHitAreas(['.link', '.none'])).toEqual([{ selector: '.link', width: 61, height: 45 }, { selector: '.none', missing: true }]);
    } finally {
      (globalThis as { document?: Document }).document = area;
    }
  });
  it('the plan-ready heading: focused, the tool\'s font, no shadow or outline', () => {
    const ok = { focused: true, fontFamily: '-apple-system', textFontFamily: '-apple-system', boxShadow: 'none', outlineStyle: 'none' };
    expect(() => assertReadyHeading(ok)).not.toThrow();
    expect(() => assertReadyHeading({ ...ok, fontFamily: 'Montserrat, sans-serif' })).toThrow(/font/);
    expect(() => assertReadyHeading({ ...ok, boxShadow: 'rgb(255, 255, 255) 0px 0px 0px 3px' })).toThrow(/shadow/);
    expect(() => assertReadyHeading({ ...ok, focused: false })).toThrow(/focus/);
  });
  it('the chat\'s message box must end above the tab bar at every reading', () => {
    const at = (inputBottom: number, barTop: number) => ({ inputTop: inputBottom - 31, inputBottom, barTop, barBottom: barTop + 50, viewportHeight: 844 });
    expect(() => assertChatInput({ open: at(555, 613), top: at(555, 613) })).not.toThrow();
    expect(() => assertChatInput({ open: at(555, 613), top: at(695, 613) })).toThrow(/top \(695 > 613\)/);
  });
  // US-20 AC6: a box above the bar still fails when either is off screen.
  it('a bar or message box off screen fails, though the box still ends above the bar', () => {
    expect(() => assertChatInput({ 'a second after the switch': { barTop: -506, barBottom: -456, inputTop: -597, inputBottom: -566, viewportHeight: 568 } }))
      .toThrow('the tab bar is off screen a second after the switch (-506 to -456 of 568)');
    expect(() => assertChatInput({ later: { barTop: 517, barBottom: 567, inputTop: -40, inputBottom: -9, viewportHeight: 568 } })).toThrow(/message box is off screen later/);
    expect(() => assertChatInput({ later: { barTop: 550, barBottom: 600, inputTop: 500, inputBottom: 531, viewportHeight: 568 } })).toThrow(/tab bar is off screen later/);
  });
  it('a grid opening with a date column cut under its names fails', () => {
    expect(() => assertGridLanding([{ grid: 'vitals', firstLeft: 0 }, { grid: 'blood', firstLeft: 0 }])).not.toThrow();
    expect(() => assertGridLanding([{ grid: 'blood', firstLeft: -63 }])).toThrow(/blood grid opens with a date column cut 63px/);
  });
  it('supplement controls: under 16px text or 44px tall fails', () => {
    expect(() => assertSupplementControls([{ selector: '.d', fontSize: 16, height: 44 }])).not.toThrow();
    expect(() => assertSupplementControls([{ selector: '.d', fontSize: 13, height: 44 }])).toThrow(/zooms/);
    expect(() => assertSupplementControls([{ selector: '.d', fontSize: 16, height: 31 }])).toThrow(/31px/);
  });
  it('a keyboard\'s tab ring must sit inside the tab', () => {
    expect(() => assertTabRing({ focusVisible: true, outlineStyle: 'solid', outlineOffset: '-4px' })).not.toThrow();
    expect(() => assertTabRing({ focusVisible: true, outlineStyle: 'solid', outlineOffset: '2px' })).toThrow(/not inside/);
    expect(() => assertTabRing({ focusVisible: false, outlineStyle: 'solid', outlineOffset: '-4px' })).toThrow(/keyboard/);
  });
  it('the first visit prints a failure and never throws when the page does not load, and still closes its context', async () => {
    const lines: string[] = [];
    let closed = false;
    const page = { goto: async () => { throw new Error('Timeout 30000ms exceeded'); } };
    const browser = { newContext: async () => ({ route: async () => {}, newPage: async () => page, close: async () => { closed = true; } }) };
    await expect(probeFirstVisit(browser, 'https://example.test/', 'iPhone 13 first visit', (l: string) => lines.push(l))).resolves.toBeUndefined();
    expect(lines).toEqual(['iPhone 13 first visit: ADVISORY first visit failed: Timeout 30000ms exceeded']);
    expect(closed).toBe(true);
    const refused = { newContext: async () => { throw new Error('no browser'); } };
    await expect(probeFirstVisit(refused, 'https://example.test/', 'w', (l: string) => lines.push(l))).resolves.toBeUndefined();
    expect(lines.at(-1)).toBe('w: ADVISORY first visit failed: no browser');
  });
});
