// @vitest-environment jsdom
// US-74 AC7: a BMI's range word stays out of the cell beside it. jsdom has no layout, so this pins
// the structure and the CSS; the fit itself is measured in real Chromium and WebKit.
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { cascaded, parseRules, withImports } from '../testing/css-cascade';
import { PAD, ResultsView } from './WidgetResults';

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
    for (const cell of root.querySelectorAll('.hr-widget-grid > div')) {
      expect(['flex', 'width', 'min-width'].map((p) => cascaded(cell, p, width, RULES))).toEqual(['1 1 auto', 'min-content', 'calc(50% - 6px)']);
    }
    expect(['display', 'width', 'max-width', 'white-space'].map((p) => css('.hr-widget-bmi-cat', p))).toEqual(['inline-block', 'max-content', '100%', undefined]);
    expect(css('.hr-widget-bmi-cat .hr-widget-status', 'display')).toBe('inline');
  });

  it('the block fills its section while these cells are on the page, and is left alone otherwise', () => {
    expect([draws(true), draws(false)]).toEqual(['100%', undefined]);
  });
});
