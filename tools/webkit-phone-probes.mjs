// The phone probes of the WebKit gate (tools/webkit-verify.mjs) from the design review of 2026-12-13
// (US-20 AC6, US-62 AC11, AC31): what only a real WebKit on the live store shows. Each is ADVISORY until it
// has passed on one production deploy: it prints, never throws. The assert functions are unit-tested.
import assert from 'node:assert/strict';
import { devices } from 'playwright';

const MIN_TARGET = 43.5;

// Passed directly to Playwright's evaluate; keep it self-contained. The extent a press reaches on each
// element's centre lines (elementFromPoint), so a transparent hit area counts as a person's finger does.
export function collectHitAreas(selectors) {
  return selectors.map((selector) => {
    const el = document.querySelector(selector);
    if (!el) return { selector, missing: true };
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const hits = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && (e === el || el.contains(e)); };
    const reach = (dx, dy) => { let n = 0; while (n < 120 && hits(cx + dx * (n + 1), cy + dy * (n + 1))) n++; return n; };
    return { selector, width: reach(-1, 0) + reach(1, 0) + 1, height: reach(0, -1) + reach(0, 1) + 1 };
  });
}

/** Every listed control a person can press over at least 44 x 44 CSS px (a missing one is skipped). */
export function assertHitAreas(areas) {
  const small = areas.filter((a) => !a.missing && (a.width < MIN_TARGET || a.height < MIN_TARGET));
  assert.deepEqual(small.map((a) => `${a.selector} ${a.width}x${a.height}`), [], 'tap targets under 44px');
}

/** US-62 AC31: the focused "Your plan is ready." heading draws no focus box and the tool's own font. */
export function assertReadyHeading(data) {
  assert(data.focused, 'the plan-ready heading did not take the focus');
  assert.equal(data.fontFamily, data.textFontFamily, 'the plan-ready heading is not in the tool\'s font');
  assert.equal(data.boxShadow, 'none', `the plan-ready heading draws a focus shadow (${data.boxShadow})`);
  assert.equal(data.outlineStyle, 'none', 'the plan-ready heading draws a focus outline');
}

// Passed directly to Playwright's evaluate; keep it self-contained. Where the Chat tab's bar and message box sit.
export function collectChatPlace() {
  const box = document.querySelector('.hr-tabpanel:not([hidden]) .chat-embed textarea')?.getBoundingClientRect();
  return {
    barTop: document.querySelector('.hr-tabbar').getBoundingClientRect().top,
    inputTop: box ? box.top : NaN, inputBottom: box ? box.bottom : NaN, viewportHeight: window.innerHeight,
  };
}

/** US-20 AC10: on the Chat tab the bar and the message box are on screen (a late scroll once threw them off it). */
export function assertChatOnScreen(m, when) {
  assert(m.barTop >= -0.5 && m.barTop <= m.viewportHeight + 0.5, `the tab bar is off screen ${when} (top ${m.barTop} of ${m.viewportHeight})`);
  assert(m.inputTop >= -0.5 && m.inputBottom <= m.viewportHeight + 0.5, `the chat's message box is off screen ${when} (${m.inputTop} to ${m.inputBottom} of ${m.viewportHeight})`);
}

/** US-20 AC6, AC10: the chat's message box is on screen and whole above the tab bar, at every reading. */
export function assertChatInput(data) {
  for (const [when, m] of Object.entries(data)) {
    assertChatOnScreen(m, when);
    assert(m.inputBottom <= m.barTop + 0.5, `the chat's message box runs under the tab bar ${when} (${m.inputBottom} > ${m.barTop})`);
  }
}

/** US-62 AC11: each grid opens with a whole date column beside the sticky names, never a sliver. */
export function assertGridLanding(grids) {
  for (const g of grids) {
    assert(g.firstLeft >= -0.5, `the ${g.grid} grid opens with a date column cut ${-g.firstLeft}px under its names`);
  }
}

/** Supplement dose and unit: 16px text (no iOS zoom on focus), 44px tall. */
export function assertSupplementControls(controls) {
  for (const c of controls) {
    assert(c.fontSize >= 16, `${c.selector} text is ${c.fontSize}px: iOS zooms the page on focus`);
    assert(c.height >= MIN_TARGET, `${c.selector} is ${c.height}px tall`);
  }
}

/** A tab reached by keyboard draws its ring inside itself, so the screen's edge never cuts it. */
export function assertTabRing(tab) {
  assert(tab.focusVisible, 'no tab took the keyboard focus');
  assert(tab.outlineStyle !== 'none' && parseFloat(tab.outlineOffset) < 0, `the tab's ring is not inside it (${tab.outlineStyle} ${tab.outlineOffset})`);
}

/** No submissions, telemetry, or third-party tracking from a synthetic visit. */
export function syntheticVisitRoute(route) {
  const request = route.request();
  const tracking = /sentry|clarity|google-analytics|googletagmanager|facebook|hotjar|klaviyo/.test(new URL(request.url()).hostname);
  return tracking || !['GET', 'HEAD'].includes(request.method()) ? route.abort() : route.continue();
}

const advisory = async (where, name, log, run) => {
  try { log(`${where}: ADVISORY ${name} verified ${JSON.stringify(await run())}`); } catch (error) { log(`${where}: ADVISORY ${name} failed: ${error.message}`); }
};

// US-62 AC59. Report only the control and its size. Never read a field's value. The two dialogs sit on the body.
const probeControlFonts = (page, where, log) => advisory(where, 'control fonts', log, async () => {
  const roots = '.health-tool, .chat-section, .upload-modal, .hr-modal .hr-sync-form';
  const small = await page.evaluate((roots) => [...document.querySelectorAll(`:is(${roots}) :is(input, select, textarea)`)]
    .filter(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.offsetWidth && el.offsetHeight)
    .map(el => ({ tag: el.localName, classes: el.className, size: getComputedStyle(el).fontSize }))
    .filter(el => parseFloat(el.size) < 16), roots);
  assert(!small.length, `controls under 16px ${JSON.stringify(small)}`);
  return 'every visible control 16px or more';
});

// My health on a seeded record: the small links and the supplement row.
export async function probeMyHealthTargets(page, where, log = console.log) {
  await probeControlFonts(page, where, log);
  await advisory(where, 'tap targets', log, async () => {
    const areas = await page.evaluate(collectHitAreas, ['.evidence-toggle', '.hr-storage-link', '.source-code-link', '.privacy-notice-link a']);
    assertHitAreas(areas);
    return areas;
  });
  await advisory(where, 'supplement controls', log, async () => {
    const controls = await page.evaluate(() => ['.supplement-dose', '.supplement-unit'].map((selector) => {
      const el = document.querySelector(selector);
      return { selector, fontSize: parseFloat(getComputedStyle(el).fontSize), height: el.getBoundingClientRect().height };
    }));
    assertSupplementControls(controls);
    return controls;
  });
}

// The table just shown: where each grid's first whole column starts, from its sticky names' edge.
export async function probeGridLanding(page, where, log = console.log) {
  await advisory(where, 'grid landing', log, async () => {
    await page.waitForTimeout(600); // past the grids' own scroll on mount
    await probeControlFonts(page, where, log);
    const grids = await page.evaluate(() => [...document.querySelectorAll('.md-table .bt-timeline-scroll')]
      .filter((el) => !el.closest('.alr-matrix'))
      .map((el) => {
        const names = el.querySelector('.bt-header-row .bt-cell-name').getBoundingClientRect().right;
        const cols = [...el.querySelectorAll('.bt-header-row .bt-cell-value')].map((c) => c.getBoundingClientRect());
        const first = cols.find((r) => r.right > names + 0.5);
        return { grid: el.closest('.bt-vitals-card') ? 'vitals' : 'blood', firstLeft: first ? Math.round(first.left - names) : 0 };
      }));
    assertGridLanding(grids);
    return grids;
  });
}

// On the Chat tab: the message box at the switch, with the page scrolled to its top, and the keyboard's ring
// on a tab. Puts the page back where it was.
export async function probeChatAndTabs(page, where, log = console.log) {
  const measure = () => page.evaluate(collectChatPlace);
  const y = await page.evaluate(() => window.scrollY);
  await advisory(where, 'chat message box', log, async () => {
    // The gate already read the place at the switch and a second later (US-20 AC10); no second wait here.
    const data = { 'at the switch': await measure() };
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForTimeout(300);
    data['with the page at its top'] = await measure();
    assertChatInput(data);
    return data;
  });
  await page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
  await advisory(where, 'tab focus ring', log, async () => {
    await page.locator('.hr-tabpanel:not([hidden]) .chat-embed textarea').focus();
    await probeControlFonts(page, where, log);
    for (let i = 0; i < 20 && !(await page.evaluate(() => document.activeElement?.classList.contains('hr-tab'))); i++) await page.keyboard.press('Tab');
    const tab = await page.evaluate(() => {
      const t = document.activeElement;
      const s = getComputedStyle(t);
      return { focusVisible: t.classList.contains('hr-tab') && t.matches(':focus-visible'), outlineStyle: s.outlineStyle, outlineOffset: s.outlineOffset };
    });
    assertTabRing(tab);
    return tab;
  });
}

// US-20 AC10: Back from a value page, then Chat at once. The browser's own scroll restore for that Back once
// landed after the switch and threw the page to the store's footer. Starts on My health with a row to open.
export async function probeBackThenChat(page, where, log = console.log) {
  await advisory(where, 'Back then Chat', log, async () => {
    const bar = page.locator('.hr-tabbar');
    await bar.getByRole('tab', { name: 'My health' }).tap();
    await page.locator('.md-row').last().tap();
    await page.locator('.md-page:not(.mh-settings) .md-back').waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    await page.locator('.md-page:not(.mh-settings) .md-back').tap();
    await bar.getByRole('tab', { name: 'Chat' }).tap();
    const data = { 'at the switch': await page.evaluate(collectChatPlace) };
    await page.waitForTimeout(1000);
    data['a second after the switch'] = await page.evaluate(collectChatPlace);
    assertChatInput(data);
    return data;
  });
}

// A first visit on its own guest context (no seeded record, every write and tracker aborted): the unit pills, then the
// onboarding's landing on "Your plan is ready." with synthetic answers.
// The whole visit is advisory too: a slow page or store asset prints a failure, never fails the gate.
export async function probeFirstVisit(browser, url, where, log = console.log) {
  await advisory(where, 'first visit', log, async () => {
    const ctx = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
    try {
      await ctx.route('**/*', syntheticVisitRoute);
      const page = await ctx.newPage();
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await page.locator('#heightCm').waitFor({ state: 'visible', timeout: 30000 });
      await probeControlFonts(page, where, log);
      await advisory(where, 'unit pill targets', log, async () => {
        const areas = await page.evaluate(collectHitAreas, ['label[for="heightCm"] .unit-toggle-pill', 'label[for="weightKg"] .unit-toggle-pill', '.unit-toggle-pill[aria-label^="Switch units"]']);
        assertHitAreas(areas);
        return areas;
      });
      await advisory(where, 'plan-ready heading', log, async () => {
        await page.locator('#heightCm').fill('175');
        await page.locator('#weightKg').fill('75');
        await page.locator('button:text-is("Male")').first().tap();
        await page.locator('#birthMonth').selectOption({ index: 6 });
        await page.locator('#birthYear').fill('1975');
        await page.locator('.mh-ready-title').waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForTimeout(500);
        const data = await page.evaluate(() => {
          const el = document.querySelector('.mh-ready-title');
          const s = getComputedStyle(el);
          return { focused: document.activeElement === el, fontFamily: s.fontFamily, textFontFamily: getComputedStyle(document.querySelector('.mh-ready-text')).fontFamily, boxShadow: s.boxShadow, outlineStyle: s.outlineStyle };
        });
        assertReadyHeading(data);
        return data;
      });
    } finally {
      await ctx.close();
    }
    return url;
  });
}
