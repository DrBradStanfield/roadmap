// @vitest-environment jsdom
/**
 * US-38 AC8: a guide's Copy button says "Copied" only once the browser has
 * taken the text. With no clipboard, or a refused write, the box turns into the
 * box --no-script builds (the hint above the text) and the text is selected,
 * so the reader copies it by hand instead of pasting whatever was there before.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
let script = '';
beforeAll(() => {
  html = build();
  script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
});

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'clipboard');
  getSelection()?.removeAllRanges();
});

/** The built page with its copy script run, as a reader's browser runs it. */
function page(clipboard: unknown) {
  document.body.innerHTML = html;
  Object.defineProperty(navigator, 'clipboard', { value: clipboard, configurable: true });
  new Function(script)();
  const boxes = [...document.querySelectorAll('.rmg-promptbox')] as HTMLElement[];
  return { boxes, buttons: boxes.map((b) => b.querySelector('.rmg-copy') as HTMLButtonElement | null) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

/** The box as --no-script builds it: the hint, then the text, and no button. */
function expectHandCopy(box: HTMLElement, text: string) {
  expect(box.querySelector('.rmg-copy')).toBeNull();
  expect([...box.children].map((c) => `${c.tagName} ${c.className} ${c.textContent}`)).toEqual([`P rmg-hint ${HINT}`, `PRE  ${text}`]);
  expect(getSelection()?.toString()).toBe(text);
}

describe('US-38 AC8: Copied only when the copy happened', () => {
  it('builds the script and the --no-script hint it falls back to', () => {
    expect(script).toContain('writeText');
    expect(build(['--no-script'])).toContain(`<p class="rmg-hint">${HINT}</p>`);
  });

  it('with no clipboard API, turns the box into the hand-copy box and selects its text', async () => {
    const { boxes, buttons } = page(undefined);
    buttons[0]!.click();
    await settle();
    expectHandCopy(boxes[0], FIRST);
  });

  it('when the write is refused, turns the box into the hand-copy box and selects its text', async () => {
    const writeText = vi.fn(() => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')));
    const { boxes, buttons } = page({ writeText });
    buttons[1]!.click();
    await settle();
    expect(writeText).toHaveBeenCalledWith(SECOND);
    expectHandCopy(boxes[1], SECOND);
    expect(buttons[0]!.isConnected && buttons[0]!.textContent).toBe('Copy');
  });

  it('when writeText throws at once, turns the box into the hand-copy box', async () => {
    const { boxes, buttons } = page({ writeText: () => { throw new TypeError('not a function'); } });
    buttons[0]!.click();
    await settle();
    expectHandCopy(boxes[0], FIRST);
  });

  it('says Copied only once the write is done, then Copy again after 1.5 s', async () => {
    let done: () => void = () => {};
    const writeText = vi.fn(() => new Promise<void>((r) => { done = r; }));
    const { buttons } = page({ writeText });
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
    expect(document.querySelector('.rmg-hint')).toBeNull();
  });
});
