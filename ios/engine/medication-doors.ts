// A draft carries the provider versions the person saw. Only health-core
// decides which versions are still actionable, against the file in the save's turn.
import { importHealthRecordMedications, medicationList } from '../../packages/health-core/src/health-records-medications';
import { reviewSnapshot, saveMedicationReview, type Draft } from '../../packages/health-core/src/medication-review';
import * as z from '../../packages/health-core/src/zod';
import { commit, ERASED, NOT_OPEN, open } from './cloud';
import { oneDocumentSaveAtATime } from './cloud-documents';
import { checkArgs } from './contract';
import { Refusal } from './my-data';
import { ThisPhone } from './place';
import { readUploadRecord, Refused, REFUSAL_WORDS } from './upload-doors';

const OFFER = z.looseObject({
  key: z.string(), kind: z.enum(['taking', 'stop']), drugs: z.array(z.string()), versions: z.array(z.string()),
  answers: z.array(z.unknown()), records: z.array(z.unknown()), information: z.array(z.string()),
  label: z.nullable(z.string()), dose: z.nullable(z.number()),
});
const DRAFT = z.strictObject({
  recordId: z.string(), epoch: z.int(),
  // Preserve every field for saveMedicationReview's exact comparison with the live offers.
  offers: z.array(z.custom<Draft['offers'][number]>((value) => OFFER.safeParse(value).success)),
  choices: z.array(z.union([
    z.strictObject({ kind: z.enum(['untouched', 'chooseForm', 'keep', 'stop', 'dismiss', 'remove']) }),
    z.strictObject({ kind: z.literal('taking'), drug: z.string(), dose: z.nullable(z.union([z.number(), z.literal('unconfirmed')])) }),
  ])),
});

// Neither a parser exception nor a native phone-write error may echo provider text.
function guarded(work: () => string): string {
  try { return work(); } catch (error) {
    if (error instanceof Refusal) throw error;
    if (error instanceof Refused) throw new Refusal(error.reason, REFUSAL_WORDS[error.reason]);
    throw new Refusal('invalid-edit', 'The medicine records could not be read.');
  }
}

function medicationView(record: string, now: string, device: string, review?: { recordId: string; incomplete: boolean }) {
  return guarded(() => {
    const file = readUploadRecord(record, now, device);
    return JSON.stringify(review ? reviewSnapshot(file, { ...review, now }) : medicationList(file, now));
  });
}

type Edit = { records: string } | { draft: string; incomplete: boolean };

function medicationEdit(edit: Edit, record: string, recordId: string, erase: string, now: string, device: string) {
  const asked = erase ? open : null;
  return oneDocumentSaveAtATime(async () => guarded(() => {
    if (erase ? !asked || asked !== open || String(asked.id) !== recordId : recordId !== 'phone') {
      throw new Refusal('not-open', NOT_OPEN);
    }
    if (asked?.session.refuses(erase)) throw new Refusal('erased', ERASED);
    const current = asked ? asked.session.file : readUploadRecord(record, now, device);
    const save = (file: typeof current, outcome: object) => {
      if (asked && file !== current && commit(asked, file, erase, now)) {
        throw new Refusal('phone-write', `${ThisPhone()} could not save the record.`);
      }
      const saved = asked ? JSON.stringify(asked.session.file) : file === current ? record : JSON.stringify(file);
      return JSON.stringify({ ok: true, record: saved, erase: asked?.session.eraseIdentity, outcome });
    };
    if ('records' in edit) {
      const batch = z.array(z.unknown()).parse(JSON.parse(edit.records));
      const { file, counts } = importHealthRecordMedications(current, batch, { now });
      return save(file, counts);
    }
    const draft = DRAFT.parse(JSON.parse(edit.draft));
    const result = saveMedicationReview(current, draft, { recordId, now, incomplete: edit.incomplete });
    if (!result.ok) {
      // Never commit or return a record on validation failure.
      if (result.reason === 'stale') throw new Refusal('record-changed', 'Your record changed. Check your choices again.');
      return JSON.stringify({ ok: false, record: '', outcome: { confirmed: 0 }, problem: result.problem });
    }
    const confirmed = draft.choices.filter(({ kind }) => kind === 'taking' || kind === 'stop' || kind === 'keep').length;
    return save(result.file, { confirmed });
  }));
}

export function medicationRecordsRulesJson(): string {
  checkArgs('medicationRecordsRulesJson', arguments);
  return JSON.stringify({ version: 1 });
}

export function medicationListJson(recordJson: string, nowIso: string, deviceId: string): string {
  checkArgs('medicationListJson', arguments);
  return medicationView(recordJson, nowIso, deviceId);
}

export function medicationReviewJson(recordJson: string, recordId: string, incomplete: boolean, nowIso: string, deviceId: string): string {
  checkArgs('medicationReviewJson', arguments);
  return medicationView(recordJson, nowIso, deviceId, { recordId, incomplete });
}

export async function medicationImportJson(recordsJson: string, recordJson: string, recordId: string, erase: string, nowIso: string, deviceId: string): Promise<string> {
  checkArgs('medicationImportJson', arguments);
  return medicationEdit({ records: recordsJson }, recordJson, recordId, erase, nowIso, deviceId);
}

export async function medicationReviewSaveJson(draftJson: string, incomplete: boolean, recordJson: string, recordId: string, erase: string, nowIso: string, deviceId: string): Promise<string> {
  checkArgs('medicationReviewSaveJson', arguments);
  return medicationEdit({ draft: draftJson, incomplete }, recordJson, recordId, erase, nowIso, deviceId);
}
