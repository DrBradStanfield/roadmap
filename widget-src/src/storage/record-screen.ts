import type { LpaUnit } from '@roadmap/health-core/units';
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

function readerForSlot(file: RoadmapFile, slot: string, choices: UnitChoices) {
  const prepared = prepareRecordScreen(file, slot, choices, {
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

function instantInQuarterHour(now: Date) {
  // Every date rule turns on a whole UTC hour or a local midnight, and every time-zone
  // offset is a multiple of 15 minutes, so all instants strictly inside one UTC quarter
  // hour sit on the same side of every rule. One millisecond past the slot's start stands
  // for them all (the start itself would sit on a boundary), so call order cannot change
  // the answer and it equals what the real instant gives.
  const slotMs = 15 * 60_000;
  return new Date(Math.floor(now.getTime() / slotMs) * slotMs + 1).toISOString();
}

export function screenReader(session: () => RecordSession) {
  let cache: { session: RecordSession; key: string; read: ReturnType<typeof readerForSlot> } | undefined;
  return (now: Date, choices: UnitChoices & { lpaUnit?: LpaUnit }, draft?: RecordDraft) => {
    const record = session();
    const slot = instantInQuarterHour(now);
    const key = stableStringify([record.recordRevision, record.eraseIdentity, slot, choices]);
    if (cache?.session !== record || cache.key !== key) {
      // Core reads Lp(a) from the profile. Project the web's legacy choice for display only.
      const { lpaUnit, ...systems } = choices;
      const { file } = readableView(record.file);
      const shown = lpaUnit ? { ...file, profile: { ...file.profile, lpaUnit } } : file;
      cache = { session: record, key, read: readerForSlot(shown, slot, systems) };
    }
    return cache.read(draft);
  };
}
