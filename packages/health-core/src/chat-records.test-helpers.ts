import { createEmptyFile, createLabValue, createMeasurement } from './roadmap-file';
import { CREATININE_FACTOR, EGFR_THRESHOLDS, HIGH_POTASSIUM } from './units';

export function chatRecords() {
  const now = '2026-10-21T12:30:00.000Z';
  const dates = { createdAt: now, recordedAt: '2026-10-19T12:30:00.000Z' };
  const file = createEmptyFile({ deviceId: '', now });
  const lab = createLabValue({ ...dates, id: 'lab', metricName: 'egfr', unit: 'mL/min/1.73m²', value: EGFR_THRESHOLDS.normal });
  const row = createLabValue({ ...dates, id: 'k', metricName: 'Potassium', unit: 'mmol/L', value: HIGH_POTASSIUM });
  const later = createMeasurement({ createdAt: now, recordedAt: now, id: 'later', metricType: 'creatinine', value: CREATININE_FACTOR });
  return {
    baseline: { ...file, labValues: [lab] },
    current: { ...file, labValues: [lab, row] },
    outdated: { ...file, labValues: [lab, row], measurements: [later] },
  };
}
