// @vitest-environment jsdom
// US-62 AC8c: on a value's own page, a core value's history rows (LDL and weight here) say the grade's words, as the
// grids' saved values do; a blood pressure's history rows still show the grade by colour alone (a stated Limit).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { ValuePage } from './ValuePage';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

type Props = ComponentProps<typeof ValuePage>;
type Row = Props['history'][number];

vi.mock('../lib/roadmap-data', () => ({ getShownErase: () => '' }));
vi.mock('../lib/server-api', () => ({ trackProductEvent: vi.fn() }));
vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
// The chart is not under test: a stand-in, so no chart library loads.
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));

const row = (id: string, metricType: string, value: number, day: string) =>
  ({ id, metricType, value, recordedAt: `${day}T00:00:00.000Z`, createdAt: day, source: 'manual', status: 'active' }) as unknown as Row;
const page = (subject: ValueSubject, history: Row[]) => render(
  <ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={history} labValues={[]}
    ctx={{ grading: { sex: 'male' }, plan: { age: 50, idealBodyWeight: 73, heightCm: 178 } as unknown as Props['ctx']['plan'], unitOf: () => 'si' }}
    onSave={vi.fn()} onCorrect={vi.fn()} onClose={() => {}} dirtyRef={{ current: false }}/>);

afterEach(cleanup);

describe('US-62 AC8c: the value page\'s history rows', () => {
  it('a core value\'s row (LDL, weight) says its grade after its number; on target, the number alone', () => {
    page({ kind: 'core', metric: 'ldl' }, [row('a', 'ldl', 5.5, '2026-01-10'), row('b', 'ldl', 1.2, '2026-03-01')]);
    expect(screen.getByRole('button', { name: '5.5mmol/L, high' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '1.2mmol/L' })).toBeTruthy();
    cleanup();
    page({ kind: 'core', metric: 'weight' }, [row('w', 'weight', 100, '2026-03-01')]);
    expect(screen.getByRole('button', { name: '100.0kg, above target' })).toBeTruthy();
  });

  it('Limit: a blood pressure\'s row is coloured by its grade but says no words', () => {
    const view = page({ kind: 'bp' }, [row('s', 'systolic_bp', 165, '2026-03-01'), row('d', 'diastolic_bp', 95, '2026-03-01')]);
    const value = view.container.querySelector('.md-history-bp .md-history-value')!;
    expect([value.className, value.textContent]).toEqual(['md-history-value md-status-bad', '165/95 mmHg']);
  });
});
