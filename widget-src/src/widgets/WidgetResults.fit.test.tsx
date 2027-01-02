// @vitest-environment jsdom
// US-74 AC7: a BMI's range word stays out of the cell beside it. jsdom has no layout, so this pins
// the structure and the CSS; the fit itself is measured in real Chromium and WebKit.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { cascaded, parseRules, withImports } from '../testing/css-cascade';
import { PAD, ResultsView, WIDTH } from './WidgetResults';

afterEach(cleanup);

const RULES = parseRules(withImports(resolve(__dirname, 'widgets.css')));
const draw = (label?: string) => render(<ResultsView results={{
  bmi: { key: 'bmi', label: 'BMI', value: '27.8', unit: '', about: '', status: label ? { label } : undefined },
  target: '<87 cm',
}} />).container;
const draws = (results: boolean) => cascaded(render(<div className="hr-widget-block">{results && <ResultsView results={{ target: '<87 cm' }} />}</div>).container.firstElementChild!, 'width', 1280, RULES);
const plain = (node: Node) => node.textContent!.split(PAD).join('');

describe('US-74 AC7: the range word and the target waist never overlap', () => {
  it.each(['Overweight range', undefined])('a line can break between the BMI and its range word (%s)', (label) => {
    const word = draw(label).querySelector('.hr-widget-bmi-cat')!;
    expect(plain(word.previousSibling!)).toBe(' '); // outside the word's own box: WebKit breaks nowhere else
    expect(plain(word)).toBe(label ? `– ${label}` : ' ');
  });

  it.each([280, 375, 1280])('at %i px the two cells stack when the word is wider than half, and it wraps when wider than the card', (width) => {
    const root = draw('Overweight range');
    const css = (selector: string, property: string) => cascaded(root.querySelector(selector)!, property, width, RULES);
    expect([css('.hr-widget-grid', 'display'), css('.hr-widget-grid', 'flex-wrap')]).toEqual(['flex', 'wrap']);
    const basis = [...root.querySelectorAll('.hr-widget-grid > div')].map((cell) => ['flex', 'min-width', 'max-width', 'flex-basis'].map((p) => cascaded(cell, p, width, RULES)));
    expect(basis).toEqual([['1 1 max-content', '0', '100%', undefined], ['1 1 max-content', '0', '100%', '200px']]);
    expect(['display', 'width', 'max-width'].map((p) => css('.hr-widget-bmi', p))).toEqual(['grid', 'max-content', '100%']);
    expect(css('.hr-widget-bmi > span', 'grid-area')).toBe('1 / 1');
    expect(['display', 'width', 'max-width', 'white-space'].map((p) => css('.hr-widget-bmi-cat', p))).toEqual(['inline-block', 'max-content', '100%', undefined]);
    expect(css('.hr-widget-bmi-cat .hr-widget-status', 'display')).toBe('inline');
  });

  it('the longest line holds its room behind every BMI', () => {
    const css = readFileSync(resolve(__dirname, 'widgets.css'), 'utf8').match(/\.hr-widget-bmi::after \{ content: "([^"]+)"; visibility: hidden;/)![1];
    expect(css.split('\\a0').join(' ')).toHaveLength('00.0 – '.length + WIDTH.category); // the longest category
  });

  it('the block fills its section while these cells are on the page, and is left alone otherwise', () => {
    expect([draws(true), draws(false)]).toEqual(['100%', undefined]);
  });
});

describe('US-74 AC7: the card keeps room for a BMI only when a weight is saved', () => {
  it.each([[320, 231, 500, 550], [375, 211, 430, 470], [590, 200, 401, 441], [591, 200, 401, 401], [1280, 200, 401, 401]])('at %i px', (width, empty, waist, weight) => {
    const room = ['', ' hr-widget--saved', ' hr-widget--saved hr-widget--weight'].map((saved) => {
      const block = render(<div className="hr-widget-block"><div className={`hr-widget${saved}`} data-widget="waist-to-height" /></div>).container;
      return cascaded(block.querySelector('.hr-widget')!, 'min-height', width, RULES);
    });
    expect(room).toEqual([`${empty}px`, `${waist}px`, `${weight}px`]);
  });
});
