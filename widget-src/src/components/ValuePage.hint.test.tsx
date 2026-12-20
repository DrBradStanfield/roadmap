// @vitest-environment jsdom
import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ValuePage } from './ValuePage';

vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => '' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

const correct = () => screen.queryByRole('button', { name: /Correct/ });
const waist = (id: string, value: number, day: string): ApiMeasurement =>
  ({ id, metricType: 'waist', value, recordedAt: `${day}T00:00:00.000Z`, createdAt: day, status: 'active' });
const page = (history: ApiMeasurement[]) => (
  <ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'core', metric: 'waist' }} history={history} labValues={[]}
    ctx={{ unitOf: () => 'si' }} onSave={vi.fn()} onCorrect={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>
);

afterEach(cleanup);

describe('US-62 AC10a (H82): Correct needs a value to tap', () => {
  it('an empty history says "No values yet." and no Correct button', () => {
    render(page([]));
    expect(screen.getByText('No values yet.')).toBeDefined();
    expect(correct()).toBeNull();
  });

  it('a history with a value shows Correct, and loses it again when the value goes', () => {
    const view = render(page([waist('w1', 90, '2026-06-01')]));
    expect(screen.queryByText('No values yet.')).toBeNull();
    expect(correct()).toBeTruthy();
    view.rerender(page([]));
    expect(correct()).toBeNull();
  });

  // H98: none then one, through the page's own Add form, its save, and the history the save hands back.
  it('an empty history gains Correct once a value is added through the Add form', async () => {
    function Host() {
      const [history, setHistory] = useState<ApiMeasurement[]>([]);
      const onSave: ComponentProps<typeof ValuePage>['onSave'] = async (tasks) => {
        const [{ date, values }] = tasks;
        setHistory([waist('w1', values.waist!, date)]);
        return new Map();
      };
      return <ValuePage tiles={[]} onOpen={() => {}} subject={{ kind: 'core', metric: 'waist' }} history={history} labValues={[]}
        ctx={{ unitOf: () => 'si' }} onSave={onSave} onCorrect={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>;
    }
    render(<Host/>);
    expect(screen.getByText('No values yet.')).toBeDefined();
    expect(correct()).toBeNull();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '90' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
    expect(screen.queryByText('No values yet.')).toBeNull();
    expect(correct()).toBeTruthy();
  });
});
