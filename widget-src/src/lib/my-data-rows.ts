// The phone's My health rows' "Oct 2026" date (US-62 AC8). The days a row and a value page
// read are health-core's `day-readings`, shared with the iPhone engine (US-62 AC45).

import type { ValueSubject } from '@roadmap/health-core/plan-rows';

/** A row's date: "Oct 2026", the day it is filed under (health-core's, replayed by the iPhone's DayText.monthYear). */
export { monthYearOfDay as monthYear } from '@roadmap/health-core/chart-days';

/** A subject's stable key: a row's React key and its page's tile map key (ValuePage). */
export const subjectKey = (s: ValueSubject) => (s.kind === 'lab' ? `lab:${s.seriesKey}` : s.kind === 'bp' ? 'bp' : s.metric);
