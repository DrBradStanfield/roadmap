// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cascaded, nest } from '../testing/css-cascade';

afterEach(() => document.body.replaceChildren());

it('wraps the name separately from the dose controls', () => {
  const name = nest('health-tool', 'supplement-row', 'span|supplement-name');
  expect(cascaded(name.parentElement!, 'flex-wrap', 320)).toBe('wrap');
  expect(cascaded(name, 'overflow-wrap', 320)).toBe('anywhere');
  expect(cascaded(name, 'flex', 320)).toBe('1 1 auto');
  expect(cascaded(nest('supplement-row', 'supplement-controls'), 'display', 320)).toBe('flex');
});

it('keeps export and the guide together without an intervening rule', () => {
  const guide = nest('health-tool', 'mh-pdf', 'mh-export', 'hr-library', 'button|hr-guide');
  for (const width of [320, 1280]) {
    expect(cascaded(guide, 'border-top', width)).toBe('0');
    expect(cascaded(guide.parentElement!, 'width', width)).toBe('auto');
    expect(cascaded(guide.parentElement!.parentElement!, 'flex-wrap', width)).toBe('wrap');
    expect(cascaded(guide, 'min-height', width)).toBe('48px');
  }
});

it('includes the sidebar padding in each 44px target', () => {
  const link = nest('health-tool', 'a|mh-nav-link');
  expect(cascaded(link, 'box-sizing', 1280)).toBe('border-box');
  expect(cascaded(link, 'padding-top', 1280)).toBe('6px');
  expect(cascaded(link, 'min-height', 1280)).toBe('44px');
});

it('pins the opaque title and Done within the scrolling sheet', () => {
  const head = nest('health-tool', 'dialog|mh-sheet', '', 'mh-settings-head');
  expect(cascaded(head, 'position', 320)).toBe('sticky');
  expect(cascaded(head, 'top', 320)).toBe('0');
  expect(cascaded(head, 'background', 320)).toBe('white');
  const back = nest('health-tool', 'dialog|mh-sheet', 'hr-library', 'button|md-back');
  expect(cascaded(back, 'position', 320)).toBe('sticky');
});

it('ignores hidden labels and draws the divider only after active or stopped supplements', () => {
  const add = nest('health-tool', 'health-section', 'supplement-add mh-add-test');
  const label = document.createElement('span');
  label.hidden = true;
  add.before(label);
  expect(cascaded(add, 'border-top', 390)).toBe('0');
  for (const cls of ['supplement-row', 'mh-record-row']) {
    const row = document.createElement('div');
    row.className = cls;
    add.before(row);
    expect(cascaded(add, 'border-top', 390)).toMatch(/^1px solid/);
    row.remove();
  }
  expect(cascaded(nest('mh-topic', 'mh-taken-title'), 'margin-bottom', 390)).toBe('0');
});

it('paints only the inner citation while preserving the 44px target', () => {
  const pill = nest('health-tool', 'suggestion-card--calm', 'suggestion-evidence-row', 'span|guideline-tag guideline-tag-clickable', 'span|');
  const target = pill.parentElement!;
  expect(cascaded(pill, 'background', 390)).toBe('var(--bt-ink-50)');
  expect(cascaded(target, 'font-size', 390)).toBe('13px');
  expect(cascaded(target, 'min-height', 390)).toBe('44px');
  expect(cascaded(target.parentElement!, 'gap', 390)).toBe('8px');
});
