import type { Comparator } from '@roadmap/health-core/lab-limits';
import type { HealthInputs } from '@roadmap/health-core/types';
import type { DocumentType } from '@roadmap/health-core/validation';
import type { DocumentView } from '@roadmap/health-core/document-save';
import type { ApiMeasurement, ApiMedication, ApiScreening } from '@roadmap/health-core/mappings';
import type { MeasurementRefusal } from '@roadmap/health-core/record-edits-bulk';
import type { AdditionalLabValue, RefusedLabValue, UnreadLabValue } from '@roadmap/health-core/lab-extraction';
export type { AdditionalLabValue };
import type { ExtractionStopCode } from '@roadmap/health-core/models';

export interface ApiReminderPreference {
  reminderCategory: string;
  enabled: boolean;
}

export interface LatestMeasurementsResult {
  history: ApiMeasurement[];
  // Only demographic and height fields for pre-filling the form.
  inputs: Partial<HealthInputs>;
  // Raw latest measurements with dates for previous labels and results fallback.
  previousMeasurements: ApiMeasurement[];
  medications: ApiMedication[];
  screenings: ApiScreening[];
  // Logged-in users only.
  supplements: ApiSupplement[];
  reminderPreferences: ApiReminderPreference[];
  // Active health documents only.
  documents: DocumentView[];
}

export type AddMeasurementResult =
  | { status: 'inserted'; row: ApiMeasurement }
  | { status: 'duplicate' }
  | { status: 'invalid' }
  // Its day has not begun anywhere on Earth.
  | { status: 'future' }
  | { status: 'error' };

export interface ApiSupplement {
  id: string;
  supplementKey: string;
  supplementName: string;
  doseValue: number | null;
  doseUnit: string | null;
  status: string;
  startedAt: string | null;
  updatedAt: string;
}

export interface PageContent {
  type: 'text' | 'image';
  content: string;
  mimeType?: string;
}

export interface ExtractedValue {
  metric: string;
  valueSI: number;
  displayValue: number;
  displayUnit: string;
  displaySystem?: import('@roadmap/health-core/units').UnitSystem;
  confidence: 'high' | 'medium' | 'low';
  question?: string;
  // Previous column date or "undated". Absent for the report date.
  recordedAt?: string;
  // YYYY-MM for a month-only previous column. Only beside "undated".
  printedMonth?: string;
  unitGuessed?: true;
  // For a printed limit ("> 60"), the values are its bound.
  comparator?: Comparator;
}

// Classification is validated server-side against DOCUMENT_TYPES.
export interface DocumentResult {
  classification: DocumentType;
  title: string;
  documentDate: string | null;
  contentMarkdown: string;
  metadata: Record<string, unknown>;
}

export interface LabImportResult {
  classification: string;
  reportDate: string | null;
  values: ExtractedValue[];
  additionalValues: AdditionalLabValue[];
  document: DocumentResult | null;
  // Lab rows the parse refused.
  droppedValueCount?: number;
  // Dropped rows with reasons.
  unreadValues?: UnreadLabValue[];
  // Values refused rather than guessed, listed under "Not saved".
  refusedValues?: RefusedLabValue[];
}

export interface ApiLabValue {
  id: string;
  metricName: string;
  value: number;
  unit: string;
  referenceLow: number | null;
  referenceHigh: number | null;
  recordedAt: string;
  source: string;
  createdAt: string;
  // For a printed limit, value is its bound.
  comparator?: Comparator;
}

// Only the daily quota names and counts each file. A failed preflight passes
// because the POST enforces the limit.
export type QuotaCheck =
  | { allowed: true; remaining: number }
  | { allowed: false; remaining: number; reason: 'quota' | 'no-key'; message?: string };

// Only the Pages key gives key_refused, no_credit or key_rate_limit (per minute).
// busy means server load. no_files means no picked file gave pages.
export type UploadErrorCode = 'rate_limit' | 'key_rate_limit' | 'busy' | 'no_files' | 'server_error' | 'network' | 'key_refused' | 'no_credit' | ExtractionStopCode;

export interface BulkSaveResult {
  saved: ApiMeasurement[];
  // Active rows already present at (user, metric, recorded_at).
  skippedDuplicates: number;
  // Submitted rows that hit a server error.
  errorCount: number;
  // Rows refused for their metric or number. Never silently drop them.
  refused: MeasurementRefusal[];
  // Rows refused because their day has not begun anywhere on Earth.
  futureRows?: number;
  // Written lab row IDs by submitted row index, for the file's archive row.
  labRows?: Array<string | null>;
}

