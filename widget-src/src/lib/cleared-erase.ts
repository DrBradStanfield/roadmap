// The last erase that cleared this browser's off-file health data. 'local' is the device record.
// Only the owner of that data may read or write the erase marker.
import { CLEARED_ERASE_KEY } from './browser-keys';
import { readErase } from '@roadmap/health-core/erase-identity';
import { ownsOffFileData, safeGetItem, safeSetItem } from './storage';

export { CLEARED_ERASE_KEY } from './browser-keys';

export function clearedEraseFor(storeId: string): string | null {
  if (!ownsOffFileData(storeId)) return null;
  try {
    const kept = JSON.parse(safeGetItem(CLEARED_ERASE_KEY) ?? 'null') as { lineage?: unknown; erase?: unknown } | null;
    return kept?.lineage === storeId && typeof kept.erase === 'string' && readErase(kept.erase) ? kept.erase : null;
  } catch {
    return null;
  }
}

export function noteClearedFor(storeId: string, erase: string): void {
  if (ownsOffFileData(storeId)) safeSetItem(CLEARED_ERASE_KEY, JSON.stringify({ lineage: storeId, erase }));
}
