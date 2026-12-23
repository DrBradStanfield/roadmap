import { moveBloodMeasurements } from './blood-tests';
import { createMeasurement } from './roadmap-file';
import { read, sample, now } from './medication-provider.fixtures';
export const name = 'Medicine' + 'x'.repeat(220);
export const typed = '<img src=x onerror=alert(1)> & "test"';
export function full(count = 1) {
  const file = read(sample(name, {}, 'MedicationRequest', '4.0.1', 'PRIVATE-PROVIDER'));
  Object.assign(file.profile, { sex: 'male', heightCm: 180, birthYear: 1970, birthMonth: 1 });
  for (const metricType of ['weight', 'waist', 'ldl', 'total_cholesterol', 'hdl', 'creatinine']) {
    const value = { ldl: 3, total_cholesterol: 5, hdl: 1 }[metricType] ?? 80;
    for (const day of [10, 11]) file.measurements.push(createMeasurement({
      id: metricType + day, metricType, value: value + day - 10, recordedAt: '2026-12-' + day, createdAt: now,
    }));
  }
  Object.assign(file, moveBloodMeasurements(file.measurements, file.labValues));
  for (let i = 0; i < count; i++) file.labValues.push({
    id: 'l' + i, metricName: 'Test sample ' + i, unit: i % 2 ? 'mg/L' : 'µg/L', value: 10,
    recordedAt: '2026-12-11', createdAt: now, referenceLow: 5, referenceHigh: 20,
    source: 'lab_import', status: 'active', correctsId: null, comparator: '<',
  });
  file.medications.push({ id: 'm', medicationKey: 'statin', drugName: 'atorvastatin', doseValue: 10, doseUnit: 'mg', updatedAt: now });
  file.supplements.push({ id: 's', supplementKey: 'custom', supplementName: typed, doseValue: 33, doseUnit: 'mg',
    startedAt: now, updatedAt: now, status: 'active' });
  Object.assign(file.screenings, { colorectalMethod: 'fit_annual', colorectalLastDate: '2026-09', colorectalResult: 'abnormal' });
  return file;
}
