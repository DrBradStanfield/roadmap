// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { cascaded, nest, parseRules, STYLES } from '../testing/css-cascade';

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

it.each([320, 390])('AC62 text and jump row at %ipx', width => {
  const rules = [...STYLES, ...parseRules(readFileSync(resolve(__dirname, 'UploadExplainer.css'), 'utf8'))];
  for (const path of [['button|suggestion-dismiss'], ['p|hr-storage-notice hr-sync-detail'],
    ['span|upload-explainer-label'], ['span|upload-explainer-chip'], ['button|btn-primary upload-lab-btn']]) {
    expect(cascaded(nest('health-tool', ...path), 'font-size', width, rules), path.join(' ')).toBe('13px');
  }
  const pill = nest('health-tool', 'mh-pills', 'button|mh-pill');
  expect(cascaded(pill, 'font-size', width)).toBe('clamp(13px, 4vw - 1px, 14px)');
  expect(cascaded(pill, 'white-space', width)).toBe('nowrap');
  expect(cascaded(pill.parentElement!, 'overflow-x', width)).toBe('auto');
  expect(cascaded(pill.parentElement!, 'grid-template-columns', width)).toBe('repeat(3, minmax(max-content, 1fr))');
  expect(cascaded(nest('md-row-label'), 'overflow-wrap', width)).toBe('anywhere');
});

it.each([320, 390])('AC62 real control boxes at %ipx', width => {
  for (const path of [['mh-pdf', 'button|action-btn'], ['button|btn-primary upload-lab-btn'],
    ['button|chat-embed-threads-btn'], ['mh-sheet', 'button|md-back'],
    ['suggestion-card--calm', 'h4|suggestion-title', 'button|suggestion-head'], ['stat-card stat-card-clickable', 'span|stat-summary']]) {
    const el = nest('health-tool', ...path);
    expect(cascaded(el, 'min-height', width), path.join(' ')).toBe('44px');
    if (el.matches('.md-back, .stat-summary, .suggestion-head')) {
      expect(cascaded(el, 'min-width', width)).toBe('44px');
    }
    if (el.matches('span')) expect(cascaded(el, 'display', width)).toMatch(/^(inline-)?flex$/);
  }
});

it.each([320, 390, 768, 769, 1200, 1440])('AC62 both PDF paths at %ipx', width => {
  for (const path of [['report-actions', 'button|action-btn'], ['email-capture-row', 'button|btn-primary']]) {
    expect(cascaded(nest('health-tool', 'mh-sections', 'mh-pdf', ...path), 'min-height', width)).toBe('44px');
  }
});

it('AC62 storage and disclaimer survive the later standalone stylesheet', () => {
  const rules = [...STYLES, ...parseRules(readFileSync(resolve(__dirname, '../../standalone/standalone.css'), 'utf8'))];
  const link = nest('hr-sync', 'p|hr-storage-notice hr-sync-detail', 'button|hr-storage-link');
  expect(cascaded(link.parentElement!, 'font-size', 320, rules)).toBe('13px');
  expect(cascaded(link, 'font', 320, rules)).toBe('inherit');
  expect(cascaded(nest('mh-foot', 'health-disclaimer'), 'font-size', 320, rules)).toBe('13px');
});

it('AC62 keeps the latest pressure intact and gives the tile padding to its control', () => {
  const latest = nest('button|md-row md-row-pressure', 'md-row-reading', 'md-row-value', 'span|md-row-latest');
  expect(cascaded(latest, 'display', 320)).toBe('inline-block');
  expect(cascaded(latest, 'white-space', 320)).toBe('nowrap');
  const summary = nest('md-page', 'md-page-tiles', 'stat-card stat-card-clickable', 'span|stat-summary');
  expect(cascaded(summary.parentElement!, 'padding-left', 320)).toBe('0');
  expect(cascaded(summary, 'align-self', 320)).toBe('stretch');
  expect(cascaded(summary, 'flex', 320)).toBe('auto');
  expect(cascaded(summary, 'padding-top', 320)).toBe('8px');
});

it.each([320, 390, 1200, 1440])('AC62 My health gate controls at %ipx', width => {
  const screen = { width, hover: width > 768 };
  for (const path of [[width > 768 ? 'a|mh-nav-link' : 'button|mh-pill'], ['button|md-row'],
    ['button|mh-head-text-btn'], ['button|mh-record-row'], ['button|mh-question-row'],
    ['button|suggestion-dismiss'], ['button|supplement-remove'], ['button|md-back'],
    ['mh-add-test', 'button|alr-add-btn'], ['mh-add-test', 'button|supplement-dropdown-item'],
    ['mh-add-test', 'button|alr-add-save'], ['mh-add-test', 'button|alr-add-cancel'],
    ['md-foot', 'button|md-foot-btn']]) {
    const el = nest('health-tool', 'mh-sections', 'mh-topics', ...path);
    expect(parseFloat(cascaded(el, 'min-height', screen) ?? ''), path.join(' ')).toBeGreaterThanOrEqual(44);
  }
  expect(cascaded(nest('health-tool', 'mh-topics'), 'gap', screen)).toBe('16px');
  const select = nest('health-tool', 'select|');
  expect(cascaded(select, 'appearance', screen)).toBe('none');
  expect(cascaded(select, 'background-image', screen)).toMatch(/^url/);
  expect(cascaded(select, 'padding-right', screen)).toBe('36px');
  expect(cascaded(nest('health-tool', 'select|supplement-unit'), 'padding-right', screen)).toBe('20px');
});

it.each([320, 390])('US-62 AC62 sentence links and value forms at %ipx', width => {
  for (const path of [
    ['hr-storage-notice', 'button|hr-storage-link'], ['privacy-notice-link', 'a|'],
    ['chat-key-gate', 'chat-key-gate-copy', 'a|'],
    ['chat-key-gate', 'chat-key-gate-fineprint', 'a|'], ['suggestion-title', 'a|'],
  ]) {
    const el = nest('health-tool', ...path);
    const style = (property: string) => cascaded(el, property, width);
    // Native buttons are inline-block. Anchors default to inline.
    expect(style('display') ?? 'inline').toBe('inline');
    expect(style('white-space') ?? 'normal').toBe('normal');
    expect(style('line-height') ?? 'inherit').toBe('inherit');
    for (const prop of ['min-height', 'padding-top', 'padding-bottom', 'margin-top', 'margin-bottom']) {
      expect(style(prop) ?? '0', path.join(' ') + ' ' + prop).toMatch(/^0(px)?$/);
    }
  }
  for (const path of [['md-add-unit'], ['alr-add-fields', 'bt-unit-chip']]) {
    const unit = nest('md-page', ...path);
    expect(cascaded(unit, 'white-space', width)).toBe('nowrap');
    expect(cascaded(unit, 'min-width', width)).toBe('2ch');
    expect(cascaded(unit, 'flex', width)).toBe('none');
  }
  for (const path of [['button|md-add-save'], ['alr-add-actions', 'button|alr-add-save'], ['alr-add-actions', 'button|alr-add-cancel']]) {
    const button = nest('md-page', ...path);
    expect(cascaded(button, 'font-size', width)).toBe('16px');
    expect(cascaded(button, 'min-height', width)).toBe('44px');
  }
});

it('US-77 leaves keyboard focus clear of both sticky sheet headers', () => {
  for (const path of [['mh-settings-head'], ['hr-library', 'button|md-back']]) {
    const header = nest('health-tool', 'dialog|mh-sheet', ...path);
    expect(cascaded(header, 'position', 390)).toBe('sticky');
    expect(cascaded(header.closest('.mh-sheet')!, 'padding-top', 390)).toBe('0');
    expect(cascaded(header, 'top', 390)).toBe('0');
    expect(cascaded(header, 'background', 390)).toBe('white');
    expect(cascaded(header, 'padding-top', 390)).toBe('var(--sheet-pad)');
    expect(cascaded(header, 'margin-inline', 390)).toBe('calc(-1 * var(--sheet-pad))');
    expect(cascaded(header, 'width', 390)).toBe('calc(100% + 2 * var(--sheet-pad))');
    expect(cascaded(header.closest<HTMLElement>('.mh-sheet')!, 'scroll-padding-top', 390)).toBe('calc(var(--sheet-pad) + 48px)');
  }
});

it.each([320, 390])('US-77 AC48 saved PSA and weight history controls at %ipx', width => {
  for (const button of [nest('health-tool', 'button|previous-value'), nest('health-tool', 'weight-still-counts', 'nowrap', 'button|')]) {
    expect(cascaded(button, 'min-height', width)).toBe('44px');
    expect(cascaded(button, 'font-size', width)).toBe('13px');
    expect(cascaded(button, 'text-transform', width)).toBe('none');
    expect(cascaded(button, 'letter-spacing', width)).toBe('normal');
  }
});

it.each([320, 390])('US-06 AC4 the medication list keeps each number beside its line, 44px rows at %ipx', width => {
  const item = nest('ol|metric-chart-events', 'li|');
  expect(cascaded(item, 'display', width)).toBe('grid');
  expect(cascaded(item, 'grid-template-columns', width)).toBe('2em minmax(0, 1fr)');
  expect(cascaded(nest('ol|metric-chart-events'), 'list-style', width)).toBe('none');
  expect(cascaded(nest('ol|metric-chart-events', 'li|', 'button|'), 'min-height', width)).toBe('44px');
  expect(cascaded(nest('ol|metric-chart-events'), 'font-size', width)).toBe('13px');
});
