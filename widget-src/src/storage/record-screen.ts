import { localDay } from '@roadmap/health-core/merge';
import type { UnitChoices } from '@roadmap/health-core/record-display-units';
import { documentShelf } from '@roadmap/health-core/record-documents';
import { confirmedInputs, projectRecordDraft, type RecordDraft } from '@roadmap/health-core/record-draft';
import { assembleRecordScreen, prepareRecordScreen } from '@roadmap/health-core/record-screen';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { readableView } from '@roadmap/health-core/readable-rows';
import { stableStringify, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { usProductSections } from '@roadmap/health-core/us-products';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { getMarketCountry } from '../lib/market-country';
import { subjectKey } from '../lib/my-data-rows';

function freeze(value: unknown) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  }
}

function readerForDay(file: RoadmapFile, day: string, choices: UnitChoices) {
  const prepared = prepareRecordScreen(file, new Date(day + 'T12:00:00').toISOString(), choices, {
    documentShelf: record => documentShelf(record, d => ({ id: d.id, title: d.title, date: d.documentDate, type: d.documentType })),
  });

  function draw(draft: RecordDraft | undefined, us: boolean) {
    const answer = assembleRecordScreen(prepared, draft && prepared.project(projectRecordDraft, draft), {
      idOf: subjectKey,
      products: SHOPIFY_SURFACE ? (sections, measures) => usProductSections(sections, measures, us, 'web') : null,
    });
    if (import.meta.env.DEV) freeze(answer);
    return answer;
  }

  let last: { key: string; answer: ReturnType<typeof draw> } | undefined;
  return ({ inputs, medications, screenings }: RecordDraft = {}) => {
    const us = SHOPIFY_SURFACE && getMarketCountry() === 'US';
    const confirmed = confirmedInputs(inputs ?? {});
    // Own keys distinguish a clear (undefined) from omission without reserving a value.
    const fields = Object.keys(confirmed).sort();
    const key = stableStringify([us, fields, confirmed, medications, screenings]);
    if (key !== last?.key) {
      const draft = fields.length || medications || screenings ? { inputs: confirmed, medications, screenings } : undefined;
      last = { key, answer: draw(draft, us) };
    }
    return last.answer;
  };
}

/** Shared read-only result per local day. Local noon makes the answer independent of call order. */
export function screenReader(session: () => RecordSession) {
  let cache: { key: string; read: ReturnType<typeof readerForDay> } | undefined;
  return (now: Date, choices: UnitChoices, draft?: RecordDraft) => {
    const record = session();
    const day = localDay(now);
    const key = stableStringify([record.recordRevision, record.eraseIdentity, day, choices]);
    if (cache?.key !== key) cache = { key, read: readerForDay(readableView(record.file).file, day, choices) };
    return cache.read(draft);
  };
}
