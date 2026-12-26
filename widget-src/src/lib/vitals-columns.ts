import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { comparatorOf, limitText, type Comparator } from '@roadmap/health-core/lab-limits';

function isoOnly(s: string): string { return s.slice(0, 10); }

// One column per date. Pair systolic and diastolic readings for that day.
// Each recorded vital carries its SI value and row id.
export interface DateColumn {
  date: string;
  weight?: number; weightId?: string;
  waist?: number; waistId?: string;
  sys?: number; sysId?: string;
  dia?: number; diaId?: string;
  /** Comparator when the field's value is a limit bound rather than exact. */
  limits?: Partial<Record<'weight' | 'waist' | 'sys' | 'dia', Comparator>>;
}

export function buildColumns(rows: ApiMeasurement[]): DateColumn[] {
  const byDate = new Map<string, DateColumn>();
  const ensure = (date: string) => {
    let c = byDate.get(date);
    if (!c) { c = { date }; byDate.set(date, c); }
    return c;
  };
  const keyOf: Record<string, 'weight' | 'waist' | 'sys' | 'dia'> = { weight: 'weight', waist: 'waist', systolic_bp: 'sys', diastolic_bp: 'dia' };
  for (const r of rows) {
    const date = isoOnly(r.recordedAt);
    const c = ensure(date);
    if (r.metricType === 'weight') { c.weight = r.value; c.weightId = r.id; }
    else if (r.metricType === 'waist') { c.waist = r.value; c.waistId = r.id; }
    else if (r.metricType === 'systolic_bp') { c.sys = r.value; c.sysId = r.id; }
    else if (r.metricType === 'diastolic_bp') { c.dia = r.value; c.diaId = r.id; }
    const key = keyOf[r.metricType];
    if (!key) continue;
    const { comparator } = comparatorOf(r);
    // A later exact value must clear the earlier limit.
    const { [key]: _old, ...others } = c.limits ?? {};
    c.limits = comparator ? { ...others, [key]: comparator } : others;
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export function pressureCell(col: DateColumn) {
  const half = (v: number | undefined, comparator?: Comparator) => v == null ? '—' : comparator ? limitText(v, 0, comparator) : v;
  const text = `${half(col.sys, col.limits?.sys)}/${half(col.dia, col.limits?.dia)}`;
  const ids = [col.sysId, col.diaId].filter((id): id is string => !!id);
  return { day: col.date, text, ids };
}
