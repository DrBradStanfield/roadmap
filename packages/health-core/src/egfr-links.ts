// The links between the two eGFR histories' pages (US-73 AC7), one rule for every client.

/** Whether the lab eGFR's page links to creatinine's: only when creatinine has a value to open
 *  (US-73 AC15; ruled 2026-11-11, R8). `current` is the active values, blood-tests.ts
 *  `currentValueRows`, each core test under its key as `metricType`, as the web's history holds them. */
export function creatinineLinkShows(current: ReadonlyArray<{ metricType: string }>): boolean {
  return current.some((row) => row.metricType === 'creatinine');
}
