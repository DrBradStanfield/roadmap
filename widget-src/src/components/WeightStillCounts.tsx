import type { ApiMeasurement } from '@roadmap/health-core/mappings';
import { dayOf, localDay } from '@roadmap/health-core/merge';
import { formatShortDate } from '../lib/constants';
import type { ValueSubject } from '@roadmap/health-core/plan-rows';

const savedToday = (recordedAt: string) => dayOf(recordedAt) === localDay(new Date());

/** One day holds one value. A new value today replaces today's reading. */
export const previousReference = (shown: string, recordedAt: string): string =>
  savedToday(recordedAt) ? `Replaces ${shown}` : `Previous: ${shown} · ${formatShortDate(recordedAt)}`;

export const WEIGHT_STILL_COUNTS_ID = 'weight-still-counts';

/** Clearing the box writes nothing, so the plan still uses the saved weight. */
export function WeightStillCounts({ previous, shown, onOpen }: {
  previous: ApiMeasurement | undefined;
  /** The saved value in the person's unit. */
  shown: string;
  onOpen: (subject: ValueSubject, from?: Element) => void;
}) {
  if (!previous) return null;
  return (
    <p id={WEIGHT_STILL_COUNTS_ID} className="weight-still-counts">
      {savedToday(previous.recordedAt)
        ? `Your plan still uses today's ${shown}. Type a new weight, or correct it in `
        : <>Your plan still uses {shown} from <span className="nowrap">{formatShortDate(previous.recordedAt)}</span>. Type a new weight, or correct this one in </>}
      <span className="nowrap">your <button type="button" onClick={e => onOpen({ kind: 'core', metric: 'weight' }, e.currentTarget)}>weight history</button>.</span>
    </p>
  );
}
