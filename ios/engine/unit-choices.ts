import { SWITCHABLE, type UnitChoices } from '../../packages/health-core/src/record-display-units';

// The widget's unit and row fixture tests still use this path.
export { cellUnitFor, systemFor } from '../../packages/health-core/src/record-display-units';

/** The choices the app sent, kept only where they are a switchable test and a real system:
 *  every reader takes them from here, so none checks again. */
export function readUnitChoices(json: string | undefined): UnitChoices {
  let raw: unknown;
  try {
    raw = JSON.parse(json || '{}');
  } catch {
    return {};
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>)
    .filter(([metric, system]) => SWITCHABLE.has(metric) && (system === 'si' || system === 'conventional'))) as UnitChoices;
}
