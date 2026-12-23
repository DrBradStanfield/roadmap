// @vitest-environment jsdom
// US-77 AC44 (web twin): a value's page draws the guide health-core links beside it, after its About link:
// urgent care on blood pressure's page, none on another value's.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { aboutPage, guideLink } from '@roadmap/health-core/library/links';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

vi.mock('../lib/sentry', () => ({ Sentry: { captureException: vi.fn() } }));
vi.mock('./HistoryPanel', () => ({ TimeSeriesChart: () => null, MixedUnitsNote: () => null }));
import { ReadingContext } from './library/ReadingLink';
import { ValuePage } from './ValuePage';

afterEach(cleanup);

function page(subject: ValueSubject) {
  const onRead = vi.fn();
  render(<ReadingContext.Provider value={onRead}><ValuePage tiles={[]} onOpen={() => {}} subject={subject} history={[]} labValues={[]}
    ctx={{ unitOf: () => 'si' }} onSave={async () => new Map()}
    onClose={() => {}} dirtyRef={{ current: false }}/></ReadingContext.Provider>);
  return onRead;
}
const guides = () => [...document.querySelectorAll('.hr-library .hr-guide')].map((b) => b.textContent);

describe('US-77 AC44: guides in context on a value page (web)', () => {
  it('blood pressure\'s page links its About page, then urgent care, and the link opens that page', () => {
    const onRead = page({ kind: 'bp' });
    const urgent = guideLink('value', 'blood_pressure')!;
    expect(guides()).toEqual([aboutPage('blood_pressure')!.label, urgent.label]);
    fireEvent.click(screen.getByRole('button', { name: urgent.label }));
    expect(onRead).toHaveBeenCalledWith(urgent.id, expect.any(HTMLElement));
  });

  it('another value\'s page links its About page alone', () => {
    page({ kind: 'core', metric: 'ldl' });
    expect(guides()).toEqual([aboutPage('ldl')!.label]);
  });
});
