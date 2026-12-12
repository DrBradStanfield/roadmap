// @vitest-environment jsdom
import { createElement, useRef } from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useAboutCardMove } from '../hooks/useAboutCardMove';
import { transition, type FocusEvent } from './about-card-move-machine';

const idle = { phase: 'idle' } as const;
const pressed = { phase: 'pressed' } as const;
const pending = { phase: 'awaitingOutside' } as const;
const leave = [idle, 'leave'] as const;

it.each([
  ['press', [pressed], [pressed], [pending]],
  ['release', [idle], [idle], [pending]],
  ['focusInside', [idle], [idle], [idle]],
  ['blurOutside', leave, leave, leave],
  ['blurWithoutTarget', leave, [pending], [pending]],
  ['outside', [idle], [pressed], leave],
] as const)('US-62 AC12 About you handles %s', (event: FocusEvent, fromIdle, fromPress, fromPending) => {
  expect(transition(idle, event)).toEqual(fromIdle);
  expect(transition(pressed, event)).toEqual(fromPress);
  expect(transition(pending, event)).toEqual(fromPending);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([true, false])('US-62 AC12 Safari blur waits for an outside press, reduced motion=%s', reduced => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  const leaveCard = vi.fn(() => true);
  function Panel({ low }: { low: boolean }) {
    const panel = useRef<HTMLDivElement>(null);
    const props = useAboutCardMove(low, leaveCard, panel);
    return createElement('div', { ref: panel }, createElement('div', props,
      createElement('button', { className: 'prefill-fields-wrapper' })));
  }
  const view = render(createElement(Panel, { low: false }));
  const button = view.getByRole('button');
  const animate = vi.fn();
  button.animate = animate;
  fireEvent.pointerDown(button);
  fireEvent.pointerUp(button);
  fireEvent.blur(button, { relatedTarget: null });
  vi.runOnlyPendingTimers();
  expect(leaveCard).not.toHaveBeenCalled();
  fireEvent.pointerDown(document.body);
  fireEvent.focusIn(document.body);
  expect(leaveCard).toHaveBeenCalledTimes(1);
  view.rerender(createElement(Panel, { low: true }));
  expect(animate).toHaveBeenCalledTimes(reduced ? 0 : 1);
});
