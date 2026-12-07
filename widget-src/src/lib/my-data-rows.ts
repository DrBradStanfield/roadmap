// The phone's My health rows' "Oct 2026" date (US-62 AC8). The days a row and a value page
// read are health-core's `day-readings`, shared with the iPhone engine (US-62 AC45).

/** A row's date: "Oct 2026", the day it is filed under. */
export function monthYear(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
}
