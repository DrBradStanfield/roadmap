import { ISO_DATE } from '@roadmap/health-core/measurement-history';

// Pass both picked and default dates as yyyy-mm-dd so they share
// the same (metric, day) slot at UTC midnight.
export function ensureIsoDatetime(value: string): string;
export function ensureIsoDatetime(value: string | undefined): string | undefined;
export function ensureIsoDatetime(value: string | undefined): string | undefined {
  if (!value) return value;
  if (ISO_DATE.test(value)) return `${value}T00:00:00.000Z`;
  return value;
}
