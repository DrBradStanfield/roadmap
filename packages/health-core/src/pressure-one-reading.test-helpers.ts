/** A report written as blood pressure numbers, through the real parser, review and Save. Synthetic values only. */
import { createEmptyFile, createMeasurement, type RoadmapFile } from './roadmap-file';
import { parseUnifiedResult, toUnifiedResult, type UnifiedExtractionResult } from './lab-extraction';
import { NO_CHOICES, type FileChoices } from './upload-choices';
import { transition, type UploadState } from './upload-flow';
import { reviewedWrites, uploadReview } from './upload-review';
import { uploadSave } from './upload-save';
import { uploadView } from './upload-view';

export const NOW = '2026-11-20T10:00:00.000Z';
export const DAY = '2026-11-01';
export type Open = Extract<UploadState, { phase: 'open' }>;

/** One printed number: `S150` a top, `D95` a bottom. `D<80` is a limit, `S??` unreadable, `D95_` has no unit, `"S150` is named in words. */
function row(text: string, recordedAt: string | undefined, extra: boolean) {
  const words = text.startsWith('"');
  const [half, ...rest] = text.replace('"', '');
  const printed = rest.join('');
  const raw = printed.replace('_', '');
  const name = half === 'S' ? 'Systolic BP' : 'Diastolic BP';
  const key = half === 'S' ? 'systolic_bp' : 'diastolic_bp';
  return {
    ...(extra ? { name } : { metric: words ? name : key, confidence: 'high' }), value: Number.isNaN(Number(raw)) ? raw : Number(raw),
    unit: printed.endsWith('_') ? '' : 'mmHg', printedName: name, ...(recordedAt ? { recordedAt } : {}),
  };
}

/** `values` and `extra` are the model's two lists. `previous` is the dated column of `values`. */
export interface Report { values?: string; extra?: string; day?: string | null; previous?: { day: string; values: string }; choices?: Partial<FileChoices> }

const list = (text = '', recordedAt?: string, extra = false) => text.split(' ').filter(Boolean).map((t) => row(t, recordedAt, extra));

export function extracted({ values, extra, day = DAY, previous }: Report): UnifiedExtractionResult {
  const answer = { classification: 'lab_report', reportDate: day, document: null, values: [...list(values), ...list(previous?.values, previous?.day)], additionalValues: list(extra, undefined, true) };
  return toUnifiedResult(parseUnifiedResult(answer), 'full');
}

export const opened = (reports: readonly Report[], platform: 'web' | 'phone' = 'web', read = extracted): Open => ({
  phase: 'open', platform, run: 1, started: NOW, firstRead: NOW,
  files: reports.map((report, i) => ({
    id: `f${i}`, name: `f${i}.pdf`, bytes: 1, hash: `h${i}`, pages: { count: 1, truncated: false },
    status: { s: 'read', extraction: read(report), choices: { ...NO_CHOICES, ...report.choices } },
  })),
});

/** A record that holds `120/80` on DAY, or one number of it: `120/` or `/80`. */
export function holding(pair: string): RoadmapFile {
  const [top, bottom] = pair.split('/');
  const held = [['systolic_bp', top], ['diastolic_bp', bottom]].filter(([, value]) => value) as Array<[string, string]>;
  return { ...createEmptyFile({ deviceId: 'd', now: NOW }), measurements: held.map(([metricType, value]) => createMeasurement({ id: `held-${metricType}`, metricType, value: Number(value), recordedAt: DAY, createdAt: NOW })) };
}

export const pressureOn = (file: RoadmapFile, day = DAY): string => {
  const on = (metric: string) => {
    const m = file.measurements.find((x) => x.status === 'active' && x.metricType === metric && x.recordedAt.slice(0, 10) === day);
    return m ? `${m.comparator ?? ''}${m.value}` : '';
  };
  return `${on('systolic_bp')}/${on('diastolic_bp')}`;
};

const io = { stopped: () => false, holds: () => false, original: () => null, mimeType: () => '', write: async () => {}, now: () => NOW };

/** The record after Save, unchanged when Save is off. */
export async function saved(s: Open, record: RoadmapFile = holding('/')): Promise<RoadmapFile> {
  const review = uploadReview(s, record, NOW);
  if (!uploadView(s, record, NOW, review, false, () => 'si').save.enabled) return record;
  const out = await uploadSave(transition(s, { type: 'saveStarted', reviewed: reviewedWrites(review) }).state, record, NOW, false, io);
  return out.ok ? out.commit(record).file : record;
}

export const orders = <T>(items: readonly T[]): T[][] =>
  (items.length < 2 ? [[...items]] : items.flatMap((item, i) => orders([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest])));
