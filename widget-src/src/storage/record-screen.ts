import type { LpaUnit } from '@roadmap/health-core/units';
import type { UnitChoices } from '@roadmap/health-core/record-display-units';
import { documentShelf } from '@roadmap/health-core/record-documents';
import { confirmedInputs, projectRecordDraft, type RecordDraft } from '@roadmap/health-core/record-draft';
import { assembleRecordScreen, prepareRecordScreen } from '@roadmap/health-core/record-screen';
import type { RecordSession } from '@roadmap/health-core/record-session';
import { readableView } from '@roadmap/health-core/readable-rows';
import { stableStringify, type RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { productSupplementMenu } from '@roadmap/health-core/us-products';
import { supplementMenu, type SupplementMenu } from '@roadmap/health-core/supplement-list';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { getMarketCountry, getPageSurface } from '../lib/market-country';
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

  function draw(draft: RecordDraft | undefined, market: string | null, posture: 'doctor' | 'brand') {
    // US-80: the products live in the Supplements list, not on the plan's cards. The web keeps the list's menu beside
    // the answer, so its ticks follow the rows it is still saving (SupplementsSection), not only the saved record.
    let menu: SupplementMenu | undefined;
    const screen = assembleRecordScreen(prepared, draft && prepared.project(projectRecordDraft, draft), {
      idOf: subjectKey,
      supplementMenu: (suggestions, results, drinkWarning) => (menu = (SHOPIFY_SURFACE && productSupplementMenu(suggestions, { results, drinkWarning, market, posture, medium: 'web' })) || supplementMenu(suggestions)),
    });
    const answer: typeof screen & { supplementMenu?: SupplementMenu } = menu ? { ...screen, supplementMenu: menu } : screen;
    if (import.meta.env.DEV) freeze(answer);
    return answer;
  }

  let last: { key: string; answer: ReturnType<typeof draw> } | undefined;
  return ({ inputs, medications, screenings }: RecordDraft = {}) => {
    const market = SHOPIFY_SURFACE ? getMarketCountry() : null;
    const posture = getPageSurface();
    const confirmed = confirmedInputs(inputs ?? {});
    // Own keys distinguish a clear (undefined) from omission without reserving a value.
    const fields = Object.keys(confirmed).sort();
    const key = stableStringify([market, posture, fields, confirmed, medications, screenings]);
    if (key !== last?.key) {
      const draft = fields.length || medications || screenings ? { inputs: confirmed, medications, screenings } : undefined;
      last = { key, answer: draw(draft, market, posture) };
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
