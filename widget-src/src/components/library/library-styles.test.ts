// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cascaded, focusOn, nest } from '../../testing/css-cascade';

afterEach(() => document.body.replaceChildren());

it('US-79 AC19: at 375px the tab supplies both gutters and the reader keeps full-width controls', () => {
  const reader = nest('health-tool', 'hr-tabpanel', 'health-input-panel', 'mh-page-host', 'hr-library');
  const tab = reader.closest('.hr-tabpanel')!;
  for (const side of ['left', 'right']) expect(cascaded(tab, 'padding-' + side, 375)).toBe('16px');
  expect(cascaded(reader, 'width', 375)).toBe('100%');
  expect(cascaded(reader, 'max-width', 1200)).toBe('42rem');
  expect(cascaded(reader, 'font-size', 375)).toBe('max(16px, 1rem)');
  expect(cascaded(reader, 'line-height', 375)).toBe('1.55');
  const title = reader.appendChild(document.createElement('h3'));
  expect(cascaded(title, 'font-size', 375)).toBe('1.6875rem');
  title.tabIndex = -1;
  title.focus();
  expect(cascaded(title, 'outline', 375)).toBe('none');
  expect(cascaded(title, 'box-shadow', 375)).toBe('none');
  for (const heading of [title, reader.appendChild(document.createElement('h4'))]) {
    expect(cascaded(heading, 'font-family', 375)).toBe('var(--font-family-base)');
    expect(cascaded(heading, 'letter-spacing', 375)).toBe('normal');
  }
  for (const tag of ['button', 'summary', 'a']) {
    const control = reader.appendChild(document.createElement(tag));
    if (tag === 'button') control.className = 'md-back';
    expect(cascaded(control, 'min-width', 375)).toBe('44px');
    expect(cascaded(control, 'min-height', 375)).toBe('44px');
  }
  const row = nest('health-tool', 'section-card', 'hr-guides-row');
  expect(cascaded(row, 'min-height', 375)).toBe('48px');
  expect(cascaded(row, 'width', 375)).toBe('100%');
  const guide = reader.appendChild(document.createElement('button'));
  guide.className = 'hr-guide';
  expect(cascaded(guide, 'min-height', 375)).toBe('48px');
  expect(cascaded(guide, 'width', 375)).toBe('100%');
});

it('US-77 AC36 keeps the SVG within the reading column at 375px', () => {
  const stage = nest('health-tool', 'hr-library', 'hr-figure');
  const svg = stage.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  expect(cascaded(stage, 'width', 375)).toBe('100%');
  expect(cascaded(svg, 'width', 375)).toBe('100%');
  expect(cascaded(svg, 'max-width', 375)).toBe('100%');
  expect(cascaded(svg, 'height', 375)).toBe('auto');
});

it('US-77 AC36 gives Replay a 44px target and a keyboard focus ring', () => {
  const stage = nest('health-tool', 'hr-library', 'hr-figure');
  const replay = stage.appendChild(document.createElement('button'));
  expect(cascaded(replay, 'min-width', 375)).toBe('44px');
  expect(cascaded(replay, 'min-height', 375)).toBe('44px');
  expect(cascaded(replay, 'inset-inline-end', 375)).toBe('0');
  const keyboard = { width: 375, states: focusOn(replay) };
  expect(cascaded(replay, 'outline', keyboard)).toBe('2px solid var(--color-brand-text)');
  expect(cascaded(replay, 'outline-offset', keyboard)).toBe('2px');
});

it('US-77 AC40 keeps step buttons full width with keyboard focus at phone widths', () => {
  const list = nest('health-tool', 'hr-library', 'hr-steps');
  const step = list.appendChild(document.createElement('li')).appendChild(document.createElement('button'));
  for (const width of [320, 375, 390]) {
    expect(cascaded(step, 'min-height', width)).toBe('44px');
    expect(cascaded(step, 'width', width)).toBe('100%');
    expect(cascaded(step, 'white-space', width)).toBe('normal');
    expect(cascaded(step, 'outline', { width, states: focusOn(step) })).toBe('2px solid var(--color-brand-text)');
  }
});
