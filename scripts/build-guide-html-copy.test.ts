/**
 * US-38 AC8: a guide's Copy button says "Copied" only once the browser has
 * taken the text. With no clipboard, or a refused write, the box turns into the
 * box --no-script builds (the hint above the text) and the text is selected,
 * so the reader copies it by hand instead of pasting whatever was there before.
 * While a copy is pending the button is disabled. It always goes back to the
 * literal "Copy", and a new press drops the last press's reset, so "Copied"
 * stays up for 1.5 s after the newest copy is taken.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const HINT = 'Select the whole block below and copy it.';
const FIRST = 'Synthetic prompt one';
const SECOND = 'Synthetic prompt two';

function build(args: string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'guide-copy-'));
  try {
    const path = join(dir, 'scratch.md');
    writeFileSync(path, `---\ntitle: "Scratch guide"\nslug: scratch\n---\n\nIntro.\n\n\`\`\`copy-box\n${FIRST}\n\`\`\`\n\n\`\`\`bootstrap-prompt\n${SECOND}\n\`\`\`\n`);
    const run = spawnSync('node', [join(here, 'build-guide-html.mjs'), path, ...args], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    return run.stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let html = '';
beforeAll(() => {
  html = build();
});

afterEach(() => {
  vi.useRealTimers();
});

/**
 * The built page in its own jsdom window with scripts on, so its <script> runs on load as a reader's
 * browser runs it. No `clipboard` leaves the page with no clipboard API. The page's setTimeout and
 * clearTimeout call the test's, so fake timers drive its 1.5 s reset. The page gets a URL because,
 * without one, a failing assertion on one of its elements prints only a localStorage SecurityError.
 */
function page(clipboard?: unknown) {
  const { window }: { window: Window } = new JSDOM(html, {
    url: 'https://example.test/',
    runScripts: 'dangerously',
    beforeParse(w: Window) {
      if (clipboard) Object.defineProperty(w.navigator, 'clipboard', { value: clipboard, configurable: true });
      w.setTimeout = ((f: () => void, ms?: number) => setTimeout(f, ms)) as unknown as Window['setTimeout'];
      w.clearTimeout = ((id?: number) => clearTimeout(id)) as unknown as Window['clearTimeout'];
    },
  });
  const boxes = [...window.document.querySelectorAll('.rmg-promptbox')] as HTMLElement[];
  return { window, boxes, buttons: boxes.map((b) => b.querySelector('.rmg-copy') as HTMLButtonElement | null) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** The box as --no-script builds it: the hint, then the text, and no button. */
function expectHandCopy(window: Window, box: HTMLElement, text: string) {
  expect(box.querySelector('.rmg-copy')).toBeNull();
  expect([...box.children].map((c) => `${c.tagName} ${c.className} ${c.textContent}`)).toEqual([`P rmg-hint ${HINT}`, `PRE  ${text}`]);
  expect(window.getSelection()?.toString()).toBe(text);
}

describe('US-38 AC8: Copied only when the copy happened', () => {
  it('builds one script and the --no-script hint it falls back to', () => {
    expect(html.match(/<script>/g)).toHaveLength(1);
    expect(html).toContain('writeText');
    expect(build(['--no-script'])).toContain(`<p class="rmg-hint">${HINT}</p>`);
  });

  it('with no clipboard API, turns the box into the hand-copy box and selects its text', async () => {
    const { window, boxes, buttons } = page();
    expect('clipboard' in window.navigator).toBe(false);
    buttons[0]!.click();
    await settle();
    expectHandCopy(window, boxes[0], FIRST);
  });

  it('when the write is refused, turns the box into the hand-copy box and selects its text', async () => {
    const writeText = vi.fn(() => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')));
    const { window, boxes, buttons } = page({ writeText });
    buttons[1]!.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(SECOND);
    expectHandCopy(window, boxes[1], SECOND);
    expect(buttons[0]!.isConnected && buttons[0]!.textContent).toBe('Copy');
  });

  it('when writeText throws at once, turns the box into the hand-copy box', async () => {
    const { window, boxes, buttons } = page({ writeText: () => { throw new TypeError('not a function'); } });
    buttons[0]!.click();
    await settle();
    expectHandCopy(window, boxes[0], FIRST);
  });

  it('when getSelection gives null, still shows the hand-copy box and throws nothing', async () => {
    const thrown: unknown[] = [];
    const note = (e: unknown) => { thrown.push(e); };
    process.on('unhandledRejection', note);
    try {
      const { window, boxes, buttons } = page();
      window.getSelection = () => null;
      buttons[0]!.click();
      await settle();
      expect([...boxes[0].children].map((c) => c.textContent)).toEqual([HINT, FIRST]);
      expect(thrown).toEqual([]);
    } finally {
      process.off('unhandledRejection', note);
    }
  });

  it('says Copied only once the write is done, then Copy again after 1.5 s', async () => {
    let done: () => void = () => {};
    const writeText = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { window, buttons } = page({ writeText });
    vi.useFakeTimers();
    buttons[0]!.click();
    expect(writeText).toHaveBeenCalledWith(FIRST);
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons[0]!.textContent).toBe('Copy');
    done();
    await vi.advanceTimersByTimeAsync(0);
    expect(buttons[0]!.textContent).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1499);
    expect(buttons[0]!.textContent).toBe('Copied');
    await vi.advanceTimersByTimeAsync(1);
    expect(buttons[0]!.textContent).toBe('Copy');
    expect(window.document.querySelector('.rmg-hint')).toBeNull();
  });

  it('is disabled while the write is pending, so a second press starts no second copy', async () => {
    let done: () => void = () => {};
    const writeText = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { buttons } = page({ writeText });
    buttons[0]!.click();
    expect([buttons[0]!.disabled, buttons[1]!.disabled]).toEqual([true, false]);
    buttons[0]!.click();
    await settle();
    expect(writeText).toHaveBeenCalledTimes(1);
    done();
    await settle();
    expect([buttons[0]!.disabled, buttons[0]!.textContent]).toEqual([false, 'Copied']);
  });

  it('pressed again at 1.4 s, stays Copied until 1.5 s after the second copy is taken', async () => {
    let done: () => void = () => {};
    const writeText = vi.fn(() => Promise.resolve());
    const { buttons } = page({ writeText });
    vi.useFakeTimers();
    buttons[0]!.click();
    await vi.advanceTimersByTimeAsync(1400);
    expect(buttons[0]!.textContent).toBe('Copied');
    writeText.mockImplementationOnce(() => new Promise<void>((r) => { done = r; }));
    buttons[0]!.click();
    await vi.advanceTimersByTimeAsync(200);
    expect([writeText.mock.calls.length, buttons[0]!.disabled, buttons[0]!.textContent]).toEqual([2, true, 'Copied']);
    done();
    await vi.advanceTimersByTimeAsync(1499);
    expect([buttons[0]!.disabled, buttons[0]!.textContent]).toEqual([false, 'Copied']);
    await vi.advanceTimersByTimeAsync(1);
    expect(buttons[0]!.textContent).toBe('Copy');
    await vi.advanceTimersByTimeAsync(5000);
    expect([buttons[0]!.disabled, buttons[0]!.textContent]).toEqual([false, 'Copy']);
  });
});
