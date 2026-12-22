import type { LabUnitRefusal } from '@roadmap/health-core/record-edits-bulk';
import { labUnitForEvent } from '@roadmap/health-core/product-events';
import { labUnitTaken, resolveLabCatalogEntry } from '@roadmap/health-core/lab-catalog';
import { trackProductEvent } from './server-api';

// Pass each refused row once, including labs the upload review never sent.
// Omit the unit if it isn't a unit word. Count a blank as `(blank)`.
export function countRefusedSpellings(refused: LabUnitRefusal[]): void {
  for (const row of refused) {
    if (!labUnitTaken(resolveLabCatalogEntry(row.key), row.unit)) {
      const unit = labUnitForEvent(row.unit);
      trackProductEvent('lab_unit_refused', unit ? { key: row.key, unit } : { key: row.key });
    }
  }
}
