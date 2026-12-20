// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cascaded, nest } from '../testing/css-cascade';

afterEach(() => document.body.replaceChildren());

it('US-62 AC62 phone text and reading hierarchy', () => {
  const size = (...classes: string[]) => cascaded(nest(...classes), 'font-size', 390);
  for (const cls of ['md-row-meta', 'md-row-prev', 'md-row-unit', 'hr-tab', 'stat-label',
    'plan-empty-example-label', 'guideline-tag']) expect(size(cls), cls).toBe('13px');
  expect(size('evidence-refs', 'a|')).toBe('13px');
  expect(size('md-row-label')).toBe('15px');
  expect(size('md-row-value')).toBe('17px');
  expect(cascaded(nest('md-row-value'), 'font-weight', 390)).toBe('600');
  const prose = nest('suggestion-card--calm', 'suggestion-desc');
  expect(cascaded(prose, 'font-size', 390)).toBe('15px');
  expect(cascaded(prose, 'line-height', 390)).toBe('1.5');
});

it('US-62 AC62 phone control heights and upload close width', () => {
  const fields = readFileSync(resolve(__dirname, 'fields.css'), 'utf8');
  expect(fields).toContain('--control-height: 44px');
  expect(fields).toContain('min-height: var(--control-height)');
  expect(cascaded(nest('md-add-save'), 'height', 375)).toBe('var(--control-height)');
  for (const path of [['chat-threads-btn'], ['chat-key-gate-form', 'input|'], ['chat-key-gate-form', 'button|'],
    ['upload-connect-skip'], ['upload-btn-primary'], ['md-history-row', 'button|bt-cell-value'],
    ['button|md-history-correct'], ['bt-vitals-bp-inputs', 'input|bt-input'], ['input|bt-input'],
    ['alr-add-actions', 'button|alr-add-save']]) {
    expect(cascaded(nest(...path), 'min-height', 375), path.join(' ')).toBe('44px');
  }
  for (const dim of ['width', 'height']) expect(cascaded(nest('upload-modal-close'), dim, 375)).toBe('44px');
});
