import { localDay } from '@roadmap/health-core/merge';
import type { UnitChoices } from '@roadmap/health-core/record-display-units';
import { documentShelf } from '@roadmap/health-core/record-documents';
import { projectRecordDraft, type RecordDraft } from '@roadmap/health-core/record-draft';
import { derivedHistory, egfrRow } from '@roadmap/health-core/record-derived-rows';
import { recordMedicationForm } from '@roadmap/health-core/record-medication-form';
import { recordMedicineRows } from '@roadmap/health-core/record-medicine-rows';
import { recordScreeningForms } from '@roadmap/health-core/record-screening-form';
import { myData, profileRows } from '@roadmap/health-core/record-rows';
import { derivePlanInputs, derivePlanLabs, labEgfrOf } from '@roadmap/health-core/plan-inputs';
import { screeningHistories } from '@roadmap/health-core/record-screening-history';
import { buildRecordScreen } from '@roadmap/health-core/record-screen';
import type { RecordSession } from '@roadmap/health-core/record-session';
import type { RoadmapFile } from '@roadmap/health-core/roadmap-file';
import { usProductSections } from '@roadmap/health-core/us-products';
import { SHOPIFY_SURFACE } from '../lib/build-flags';
import { getMarketCountry } from '../lib/market-country';
import { subjectKey } from '../lib/my-data-rows';

// A cleared field (own undefined) differs from an omitted field. Keep only the last answer.
function keyOf(value: unknown) {
  return JSON.stringify(value, (_, v) => v === undefined ? { cleared: true } : v);
}

/** Prepare one readable copy for repeated form edits on the same day. Only a change
 *  in the profile fields a derived history reads needs to rebuild that history. */
function prepareRecordScreen(file: RoadmapFile, now: Date, choices: UnitChoices) {
  const iso = now.toISOString();
  const saved = derivePlanInputs(file, now);
  const lab = labEgfrOf(file.labValues);
  const labs = derivePlanLabs(file);
  const rows = myData(file, iso, choices, saved);
  const screeningHistory = screeningHistories(file);
  const demographics = ({ sex, birthYear, birthMonth }: RoadmapFile['profile']) => JSON.stringify([sex, birthYear, birthMonth]);
  let egfr = { key: demographics(file.profile), row: rows.egfr };
  let waist = { height: file.profile.heightCm, history: derivedHistory(file, iso, true) };

  return (draft?: RecordDraft) => {
    const { profile, derived } = draft ? projectRecordDraft(file, saved, lab, now, draft) : { profile: file.profile, derived: saved };
    const shown = { ...file, profile };
    const key = demographics(profile);
    if (key !== egfr.key) egfr = { key, row: egfrRow(shown, iso) };
    if (profile.heightCm !== waist.height) waist = { height: profile.heightCm, history: derivedHistory(shown, iso, true) };
    const displayed = draft ? {
      ...rows, ...profileRows(shown, iso), egfr: egfr.row,
      ...recordScreeningForms(shown, now, derived),
      ...(draft.medications && {
        medications: recordMedicationForm(derived.medications),
        medicines: recordMedicineRows(draft.medications),
      }),
    } : rows;
    return { whtr: waist.history, prepared: { profile, derived, labs, rows: displayed, screeningHistory } };
  };
}

function savedScreen(file: RoadmapFile, now: Date, choices: UnitChoices) {
  const prepare = prepareRecordScreen(file, now, choices);
  const documents = documentShelf(file, d => ({ id: d.id, title: d.title, date: d.documentDate, type: d.documentType }));

  function draw(draft: RecordDraft | undefined, us: boolean) {
    const { whtr, prepared } = prepare(draft);
    const screen = buildRecordScreen(file, now.toISOString(), choices, {
      prepared, idOf: subjectKey, documentShelf: () => documents,
      products: SHOPIFY_SURFACE ? (sections, measures) => usProductSections(sections, measures, us, 'web') : null,
    });
    return { ...screen, whtr };
  }

  let last: { key: string; answer: ReturnType<typeof draw> } | undefined;
  return (draft?: RecordDraft) => {
    const us = SHOPIFY_SURFACE && getMarketCountry() === 'US';
    const key = keyOf([draft, us]);
    if (key !== last?.key) last = { key, answer: draw(draft, us) };
    return last.answer;
  };
}

/** File replacement covers remote merges. The session count covers in-place edits before persistence. */
export function screenReader(session: () => RecordSession, view: () => RoadmapFile) {
  let cache: { file: RoadmapFile; key: string; read: ReturnType<typeof savedScreen> } | undefined;
  return (now: Date, choices: UnitChoices, draft?: RecordDraft) => {
    const { file, recordRevision } = session();
    const key = keyOf([recordRevision, file.meta.eraseEpoch, localDay(now), choices]);
    if (cache?.file !== file || cache.key !== key) {
      cache = { file, key, read: savedScreen(view(), new Date(now), { ...choices }) };
    }
    return cache.read(draft);
  };
}
