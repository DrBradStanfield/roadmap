/**
 * US-13 AC27, amended 2026-12-07 (owner: "iPhone matches the web"): a copy (an equal reading of the same test and day in
 * one upload, never saved) of a reading the write refuses shows that refusal's words on both clients, so the phone says
 * neither reading saves. Each row of the table is drawn by the phone's view (`uploadView`) and the web's list
 * (`uploadList`) from one review, and their lines are pinned equal (owner, 2026-12-07, "iPhone copy rows match the web"):
 * a refused copy with no conflict shows the words alone, as the web's `refused` row; a copy of a winner refused under
 * its Replace shows its caption and the words, as the web's `copy` row.
 * Mutations (each failed first, before the fix): restoring `!v.copy` on the view row's `error` (upload-view.ts `rowOf`)
 * fails both refused-copy rows; dropping `!!v.copy` from `refusedRow` fails the copy of a winner refused under its
 * Replace; keeping the caption on a refused copy (`copy` in `valueRow`) fails the copy of a refused winner; dropping its
 * conflict term fails the copy refused under its Replace.
 * Synthetic values only.
 */
import { describe, expect, it } from 'vitest';
import { core, DAY, EMPTY, NOW, recordWith } from './import-review.test-helpers';
import { NOT_SAVED_TEXT } from './import-review';
import type { ExtractedValue, UnifiedExtractionResult } from './lab-extraction';
import type { RoadmapFile } from './roadmap-file';
import { NO_CHOICES, type FileChoices } from './upload-choices';
import type { UploadState } from './upload-flow';
import { uploadList } from './upload-list';
import { uploadReview } from './upload-review';
import { uploadView } from './upload-view';
import { allRows } from './upload-view.property.base.test-helpers';
import { PRESSURE_ORDER } from './validation';

type Open = Extract<UploadState, { phase: 'open' }>;
const labRead = (values: ExtractedValue[], choices: FileChoices): Open['files'][number] => ({
  id: 'f0', name: 'f0.pdf', bytes: 1, hash: 'h-f0', pages: { count: 1, truncated: false },
  status: { s: 'read', extraction: { classification: 'lab_report', reportDate: DAY, values, additionalValues: [], unrecognized: [], document: null } satisfies UnifiedExtractionResult, choices },
});

const ldl = core({ metric: 'ldl', valueSI: 3.1, displayValue: 3.1 });
// A pair the wrong way up, read twice: the second pair is a copy of the first, which the write refuses.
const turned = [core({ metric: 'systolic_bp', valueSI: 80, displayValue: 80, displayUnit: 'mmHg' }), core({ metric: 'diastolic_bp', valueSI: 120, displayValue: 120, displayUnit: 'mmHg' })];

/** Each case: the report's values, the row checked, then what each client draws for it. `phone` null: no row. */
type Case = { name: string; values: ExtractedValue[]; ref: string; record?: RoadmapFile; replace?: boolean;
  phone: { copy: string | null; error: string | null } | null; web: { status: string; caption: string | null; error: string | null } };
// A held pair on the report's day: the turned pair conflicts with it; the winners' Replace makes them refused.
const HELD = recordWith([{ kind: 'measurement', metricType: 'systolic_bp', value: 130, recordedAt: DAY }, { kind: 'measurement', metricType: 'diastolic_bp', value: 85, recordedAt: DAY }]);
const TABLE: Case[] = [
  { name: 'a copy of an accepted winner', values: [ldl, ldl], ref: 'v1',
    phone: null, web: { status: 'copy', caption: NOT_SAVED_TEXT.sameDay, error: null } },
  { name: 'a copy of a refused winner', values: [...turned, ...turned], ref: 'v2',
    phone: { copy: null, error: PRESSURE_ORDER }, web: { status: 'refused', caption: PRESSURE_ORDER, error: PRESSURE_ORDER } },
  { name: 'the refused winner itself', values: [...turned, ...turned], ref: 'v0',
    phone: { copy: null, error: PRESSURE_ORDER }, web: { status: 'refused', caption: PRESSURE_ORDER, error: PRESSURE_ORDER } },
  { name: 'the accepted winner itself', values: [ldl, ldl], ref: 'v0',
    phone: { copy: null, error: null }, web: { status: 'saves', caption: null, error: null } },
  { name: 'a copy of a winner refused under its Replace', values: [...turned, ...turned], ref: 'v2', record: HELD, replace: true,
    phone: { copy: NOT_SAVED_TEXT.sameDay, error: PRESSURE_ORDER }, web: { status: 'copy', caption: NOT_SAVED_TEXT.sameDay, error: PRESSURE_ORDER } },
  { name: 'a copy of a kept conflict (no Replace): nothing refused', values: [...turned, ...turned], ref: 'v2', record: HELD,
    phone: { copy: NOT_SAVED_TEXT.sameDay, error: null }, web: { status: 'copy', caption: NOT_SAVED_TEXT.sameDay, error: null } },
];

describe('US-13 AC27 (owner, 2026-12-07): a copy row shows its winner\'s refusal on both clients', () => {
  it.each(TABLE)('$name', ({ values, ref, record = EMPTY, replace, phone, web }) => {
    const id = (metric: string) => record.measurements.find((m) => m.metricType === metric)!.id;
    const choices = replace ? { ...NO_CHOICES, replace: { v0: id('systolic_bp'), v1: id('diastolic_bp') } } : NO_CHOICES;
    const draw = (platform: 'phone' | 'web') => {
      const s: Open = { phase: 'open', platform, run: 1, files: [labRead(values, choices)], started: NOW, firstRead: NOW };
      return { s, review: uploadReview(s, record, NOW) };
    };
    const p = draw('phone');
    const row = allRows(uploadView(p.s, record, NOW, p.review, false)).find((r) => r.ref === ref);
    expect(row ? { copy: row.copy, error: row.error } : null).toEqual(phone);
    // A copy (every case's v2) never shows a conflict line on the phone, and never offers or holds a Replace.
    if (row && ref === 'v2') expect([row.conflict, row.replace, row.replacing]).toEqual([null, null, false]);
    const w = draw('web');
    const listed = uploadList(w.s, record, NOW, w.review, () => 'si').rows.find((r) => r.ref === ref)!;
    expect({ status: listed.status.kind, caption: listed.caption, error: listed.error }).toEqual(web);
    // The two clients' lines, pinned equal wherever the phone draws the row: the phone draws its copy caption, then its
    // error (UploadReviewView.swift `valueText`); the web its caption unless that is its error, then its error
    // (UploadListRow.tsx).
    const lines = (xs: Array<string | null | undefined>) => xs.filter((x): x is string => x != null);
    if (row) expect(lines([row.copy, row.conflict, row.error])).toEqual(lines([listed.caption !== listed.error ? listed.caption : null, listed.error]));
  });
});
