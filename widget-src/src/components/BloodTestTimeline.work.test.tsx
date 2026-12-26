// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import * as input from '@roadmap/health-core/cell-input';
import * as cells from '../lib/blood-test-cell';
import { history } from './BloodTestTimeline.test-helpers';
import { BloodTestTimeline } from './BloodTestTimeline';

it('US-62 AC57 parses one edit once and leaves saved trends alone', () => {
  const geometry = vi.spyOn(cells, 'trendGeometry');
  const convert = vi.spyOn(cells, 'cellFromSI');
  const parse = vi.spyOn(input, 'readTypedValue');
  const rows = history([['ldl', 3, '2025-01-01'], ['ldl', 4, '2025-01-02']]);
  const grid = (unitSystem: 'si' | 'conventional') => <BloodTestTimeline bloodTestHistory={rows}
    unitSystem={unitSystem} unitOverrides={{}} onToggleFieldUnit={vi.fn()} onSaveBatch={vi.fn()} isSaving={false}/>;
  const view = render(grid('si'));
  expect(geometry).toHaveBeenCalledOnce();
  vi.clearAllMocks();
  fireEvent.change(view.container.querySelector('[data-metric="ldl"] .bt-cell-draft input')!, { target: { value: '3.2' } });
  expect.soft(parse.mock.calls.filter(([, text]) => text).length).toBe(1);
  expect.soft(geometry.mock.calls.length).toBe(0);
  expect.soft(convert.mock.calls.length).toBe(0);
  vi.clearAllMocks();
  view.rerender(grid('conventional'));
  expect(geometry).toHaveBeenCalledOnce();
  expect(convert).toHaveBeenCalled();
  vi.restoreAllMocks();
});
