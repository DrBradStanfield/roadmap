
// Pass active values with each core test's key as metricType.
export function creatinineLinkShows(current: ReadonlyArray<{ metricType: string }>): boolean {
  return current.some((row) => row.metricType === 'creatinine');
}
