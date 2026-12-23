import { useCallback, useMemo, useState } from 'react';
import { BLOOD_TEST_METRICS, VITAL_METRICS, type ApiMeasurement, type ApiMedication, type ApiScreening } from '@roadmap/health-core/mappings';
import type { DocumentView } from '@roadmap/health-core/document-save';
import type { ApiLabValue, ApiSupplement, LatestMeasurementsResult } from '../lib/api-types';
import { loadLabValuesSync } from '../lib/roadmap-data';

const sameRows = (a: ApiMeasurement[], b: ApiMeasurement[]) =>
  a.length === b.length && a.every((r, i) => r.id === b[i].id && r.value === b[i].value && r.recordedAt === b[i].recordedAt);

interface RecordLists {
  medications: ApiMedication[];
  screenings: ApiScreening[];
  supplements?: ApiSupplement[];
  documents: DocumentView[];
}

function upsert<T>(rows: T[], match: (r: T) => boolean, build: (old: T | undefined) => T): T[] {
  const i = rows.findIndex(match);
  return i >= 0 ? [...rows.slice(0, i), build(rows[i]), ...rows.slice(i + 1)] : [...rows, build(undefined)];
}

// The store is authoritative. List patches precede the save and the next read confirms or replaces them.
export function useRecordState(initial: LatestMeasurementsResult | null | undefined) {
  const [previousMeasurements, setPreviousMeasurementsRaw] = useState<ApiMeasurement[]>(() => initial?.previousMeasurements ?? []);
  const setPreviousMeasurements = useCallback((next: ApiMeasurement[]) => setPreviousMeasurementsRaw(prev => (sameRows(prev, next) ? prev : next)), []);
  // Read all active measurements at mount so saved values don't show Add during load.
  // Reread after each save.
  const [history, setHistory] = useState<ApiMeasurement[]>(() => initial?.history ?? []);
  const bloodTestHistory = useMemo(() => history.filter(r => BLOOD_TEST_METRICS.includes(r.metricType)), [history]);
  const vitalsHistory = useMemo(() => history.filter(r => VITAL_METRICS.includes(r.metricType)), [history]);
  const [documentHistory, setDocumentHistory] = useState<DocumentView[]>(() => initial?.documents ?? []);
  const [labValueHistory, setLabValueHistory] = useState<ApiLabValue[]>(() => loadLabValuesSync() ?? []);
  const [medications, setMedications] = useState<ApiMedication[]>(() => initial?.medications ?? []);
  const [screenings, setScreenings] = useState<ApiScreening[]>(() => initial?.screenings ?? []);
  const [supplements, setSupplements] = useState<ApiSupplement[]>(() => initial?.supplements ?? []);

  const applyLists = useCallback((r: RecordLists) => {
    setMedications(r.medications);
    setScreenings(r.screenings);
    if (r.supplements) setSupplements(r.supplements);
    setDocumentHistory(r.documents);
  }, []);
  const clearForErase = useCallback(() => {
    setPreviousMeasurements([]);
    setHistory([]);
    setLabValueHistory([]);
    setDocumentHistory([]);
    setMedications([]);
    setScreenings([]);
    setSupplements([]);
  }, [setPreviousMeasurements]);
  const patchMedication = useCallback((key: string, build: (old?: ApiMedication) => ApiMedication) =>
    setMedications(prev => upsert(prev, m => m.medicationKey === key, build)), []);
  const patchScreening = useCallback((key: string, build: (old?: ApiScreening) => ApiScreening) =>
    setScreenings(prev => upsert(prev, s => s.screeningKey === key, build)), []);
  const patchSupplement = useCallback((key: string, build: (old?: ApiSupplement) => ApiSupplement) =>
    setSupplements(prev => upsert(prev, s => s.supplementKey === key, build)), []);
  // A stopped key stays reserved for later additions, as it is after a reload.
  const stopSupplement = useCallback((key: string) =>
    setSupplements(prev => prev.map(s => s.supplementKey === key ? { ...s, status: 'stopped', updatedAt: new Date().toISOString() } : s)), []);

  const dropDocument = useCallback((id: string) => setDocumentHistory(prev => prev.filter(d => d.id !== id)), []);

  return {
    previousMeasurements, history, bloodTestHistory, vitalsHistory, documentHistory, labValueHistory, medications, screenings, supplements,
    setPreviousMeasurements, setHistory, setLabValueHistory,
    applyLists, clearForErase, patchMedication, patchScreening, patchSupplement, stopSupplement, dropDocument,
  };
}
