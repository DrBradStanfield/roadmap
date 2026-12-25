// @vitest-environment jsdom
/** US-20 AC8a: every value box in the vitals matrix is marked while it has the focus. jsdom applies no :focus-visible, so
 *  this resolves the cascade from styles.css on the drawn boxes (testing/css-cascade.ts). Synthetic values. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { StartingInfoVitals } from './StartingInfoVitals';
import { cascaded, focusOn } from '../testing/css-cascade';

afterEach(() => { cleanup(); localStorage.clear(); });

const day = '2026-09-01T00:00:00.000Z';
const boxes = () => [...render(
  <div className="health-tool">
    <StartingInfoVitals vitalsHistory={[{ id: 'w1', metricType: 'weight', value: 80, recordedAt: day, createdAt: day, status: 'active' }]} unitSystem="si"
      onSave={vi.fn()} onCorrectValue={vi.fn()} formStage={4} unitOverrides={{}} onToggleFieldUnit={() => {}}/>
  </div>,
).container.querySelectorAll<HTMLInputElement>('input.bt-input')];
const mark = (box: Element, width: number, focused: boolean) =>
  ['border-bottom', 'outline', 'box-shadow'].map((property) => cascaded(box, property, { width, states: focused ? focusOn(box) : [] }));

it.each([390, 1280])('US-20 AC8a: at %i px each box, blood pressure included, gets the teal underline on focus', (width) => {
  const drawn = boxes();
  expect(drawn.filter((box) => /blood pressure/.test(box.getAttribute('aria-label')!))).toHaveLength(4); // the new day and the saved one
  for (const box of drawn) {
    expect(mark(box, width, false), box.getAttribute('aria-label')!).toEqual(['1px solid transparent', 'none', 'none']);
    // Forced colours draw every underline and the transparent outline.
    expect(mark(box, width, true), box.getAttribute('aria-label')!).toEqual(['1.5px solid var(--color-brand)', '2px solid transparent', 'none']);
  }
});

it('US-20 AC8a: a blood pressure box in error keeps its red underline on focus', () => {
  const box = boxes().find((b) => /^Systolic/.test(b.getAttribute('aria-label')!))!;
  fireEvent.change(box, { target: { value: '999' } });
  expect(box.className).toContain('bt-input-error');
  expect(mark(box, 1280, true)[0]).toBe('1.5px solid var(--bt-bad)');
});
