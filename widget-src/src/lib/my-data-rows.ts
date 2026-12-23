
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

export { monthYearOfDay as monthYear } from '@roadmap/health-core/chart-days';

// A subject's stable key is both the row's React key and the page's tile map key.
export const subjectKey = (s: ValueSubject) => (s.kind === 'lab' ? `lab:${s.seriesKey}` : s.kind === 'bp' ? 'bp' : s.metric);
