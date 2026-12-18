// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { cascaded, nest } from '../../testing/css-cascade';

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
  expect(cascaded(title, 'font-size', 375)).toBe('27px');
  for (const tag of ['button', 'summary', 'a']) {
    const control = reader.appendChild(document.createElement(tag));
    expect(cascaded(control, 'min-height', 375)).toBe('44px');
  }
  const row = reader.appendChild(document.createElement('button'));
  row.className = 'hr-guide';
  expect(cascaded(row, 'min-height', 375)).toBe('48px');
  expect(cascaded(row, 'width', 375)).toBe('100%');
});
