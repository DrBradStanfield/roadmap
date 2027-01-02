import { isOfferedRef } from './import-review';
import type { RoadmapFile } from './roadmap-file';
import { inFlight, type UploadState } from './upload-flow';
import { planIsEmpty, uploadSavePlan } from './upload-plan';
import type { UploadReview } from './upload-review';
import { readyFit, readyLetter, resultQuestion, SCREENING_BOX_TEXT, type ResultQuestion, type ScreeningBox, type ScreeningPerson } from './upload-screening';
import { declineLabel, UPLOAD_TEXT } from './upload-text';
import { documentDateLine, saveLabel } from './upload-view';

export interface ScreeningLine { lead: string; type: string; tail: string; checked: boolean; disabled: boolean; result: ResultQuestion | null }
export interface FitLine { fileId: string; title: string; printed?: string | undefined; line?: string | undefined; screening?: ScreeningLine; day?: string | null; dayLabel?: string; pickerLine?: string; ready: boolean }
const screeningLine = (box: ScreeningBox, type: string, lead: string, tail: string): ScreeningLine => ({
  lead, type, tail, checked: !!box.date && box.ticked, disabled: !box.date || !!box.disabled, result: resultQuestion(box),
});

// Uploaded Markdown in letter text and previews must be shown as text only, never as HTML.
/** `letterRows` only for a phone app that draws them (ScreeningPerson `letters`). */
export interface ListPage { fits?: FitLine[]; letterRows?: FitLine[]; save: string; close: string; letters: Array<{ fileId: string; text: string; preview: string; pickerLine: string; screening?: ScreeningLine; line?: string }> }

export const readyFits = (page: ListPage) => page.fits?.filter(row => row.ready).map(row => row.fileId) ?? [];

export const letterPreview = (text: string): string => (text.length > 300 ? `${text.slice(0, 300)}...` : text);

// Use the same review and cloud connection as the save plan. Without the person, no screening box appears.
export function uploadListPage(s: UploadState, record: RoadmapFile, now: string, review: UploadReview, cloudConnected: boolean, person?: ScreeningPerson): ListPage {
  const plan = uploadSavePlan(s, record, now, review, cloudConnected, person);
  const offered = plan.fits?.some(row => row.screening) || review.classification.values.some((v) => isOfferedRef(v.ref) && (v.group === 'sure' || v.group === 'unsure' || v.group === 'waiting'));
  const letterRows = person?.letters ? plan.documents.flatMap(({ fileId, fields, screening: box, line }): FitLine[] => {
    if (!box) return line ? [{ fileId, title: fields.title, line, ready: false }] : [];
    const screening = screeningLine(box, box.type, SCREENING_BOX_TEXT.lead, SCREENING_BOX_TEXT.tail(box.date));
    return [{ fileId, title: screening.lead + screening.type + screening.tail, screening, ready: readyLetter(box), day: fields.documentDate, dayLabel: UPLOAD_TEXT.documentDate,
      pickerLine: UPLOAD_TEXT.setDate, ...(box.result === null && box.hint ? { line: box.hint } : {}) }];
  }) : [];
  return {
    ...(letterRows.length ? { letterRows } : {}),
    ...(plan.fits && { fits: plan.fits.map(({ fileId, screening: box, title, printed, line }) => ({
      fileId, title, printed, line, ready: readyFit(box),
      ...(box && { day: box.date, dayLabel: UPLOAD_TEXT.dayOfTest, pickerLine: box.date ? documentDateLine(box.date) : UPLOAD_TEXT.chooseDay,
        screening: screeningLine(box, title, '', ' ' + printed) }),
    })) }),
    save: saveLabel(s, plan),
    close: s.phase === 'done' ? UPLOAD_TEXT.done : inFlight(s) || offered || !planIsEmpty(plan) || ('inbox' in s && s.inbox) ? declineLabel(s) : UPLOAD_TEXT.close,
    letters: plan.documents.map(({ fileId, fields, screening: box, line }) => ({
      fileId, text: fields.contentMd, preview: letterPreview(fields.contentMd),
      pickerLine: fields.documentDate === null ? UPLOAD_TEXT.setDate : documentDateLine(fields.documentDate),
      ...(box ? { screening: screeningLine(box, box.type, SCREENING_BOX_TEXT.lead, SCREENING_BOX_TEXT.tail(box.date)) } : {}), ...(line || (box?.result === null && box.hint) ? { line: line ?? box!.hint } : {}),
    })),
  };
}
