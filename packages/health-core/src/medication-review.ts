import { medicationOffers, type Offer, type ReviewContext } from './medication-offers';
import { newId, stampUpdatedAt } from './record-edits';
import { recordMedicineRows, recordMedicineWrite } from './record-medicine-rows';
import { saveRecordMedication } from './record-writes';
import { stableStringify, type RoadmapFile, type FileMedicationDecision } from './roadmap-file';

export type Choice =
  | { kind: 'untouched' | 'chooseForm' | 'keep' | 'stop' | 'dismiss' | 'remove' }
  | { kind: 'taking'; drug: string; dose: number | null | 'unconfirmed' };
type Snapshot = { recordId: string; epoch: number; offers: Offer[] };
export type Draft = Snapshot & { choices: Choice[] };
export const problemCodes = ['dose', 'form', 'duplicate', 'empty', 'invalid'] as const;
type Problem = { code: typeof problemCodes[number]; index?: number };
export type Review =
  | { kind: 'empty' }
  | { kind: 'pending'; snapshot: Snapshot }
  | { kind: 'reviewing'; draft: Draft; problem?: 'invalid'; detail?: Problem }
  | { kind: 'reloading'; draft: Draft; requestId: string }
  | { kind: 'saving'; draft: Draft; requestId: string }
  | { kind: 'failed'; draft: Draft; reason: 'stale' | 'save' }
  | { kind: 'saved'; remaining: Snapshot };
export type Event =
  | { kind: 'refresh'; snapshot: Snapshot }
  | { kind: 'open' | 'back' | 'erase' | 'finish' }
  | { kind: 'edit'; index: number; choice: Choice }
  | { kind: 'reload' | 'reloadFailed'; requestId: string }
  | { kind: 'reloaded'; requestId: string; snapshot: Snapshot }
  | { kind: 'save'; requestId: string }
  | { kind: 'invalid'; requestId: string; detail: Problem }
  | { kind: 'success'; requestId: string; remaining: Snapshot }
  | { kind: 'failure'; requestId: string; reason: 'stale' | 'save' };

export function reviewSnapshot(file: RoadmapFile, context: ReviewContext): Snapshot {
  return { recordId: context.recordId, epoch: file.meta.eraseEpoch ?? 0, offers: medicationOffers(file, context) };
}

const pending = (snapshot: Snapshot): Review => snapshot.offers.length ? { kind: 'pending', snapshot } : { kind: 'empty' };

export function transition(state: Review, event: Event): Review {
  if (event.kind === 'erase') return { kind: 'empty' };
  if (state.kind === 'reloading') {
    if (event.kind === 'back') return { kind: 'empty' };
    if (event.kind === 'reloadFailed' && event.requestId === state.requestId) {
      return { kind: 'failed', draft: state.draft, reason: 'stale' };
    }
    if (event.kind === 'reloaded' && event.requestId === state.requestId) {
      return transition(pending(event.snapshot), { kind: 'open' });
    }
    return state;
  }
  if (state.kind === 'saving') {
    if (event.kind === 'invalid' && state.requestId === event.requestId) {
      return { kind: 'reviewing', draft: state.draft, problem: 'invalid', detail: event.detail };
    }
    if ((event.kind === 'success' || event.kind === 'failure') && state.requestId === event.requestId) {
      return event.kind === 'success' ? { kind: 'saved', remaining: event.remaining }
        : { kind: 'failed', draft: state.draft, reason: event.reason };
    }
    return state;
  }
  if (event.kind === 'refresh' && state.kind !== 'reviewing' &&
    (state.kind !== 'failed' || state.reason === 'stale')) return pending(event.snapshot);
  if (state.kind === 'saved' && event.kind === 'finish') return pending(state.remaining);
  if (state.kind === 'pending' && event.kind === 'open') {
    return { kind: 'reviewing', draft: { ...state.snapshot, choices: state.snapshot.offers.map(() => ({ kind: 'untouched' })) } };
  }
  if (state.kind !== 'reviewing' && state.kind !== 'failed') return state;
  const { draft } = state;
  if (state.kind === 'failed' && state.reason === 'stale') {
    if (event.kind === 'reload') return { kind: 'reloading', draft, requestId: event.requestId };
    return event.kind === 'back' ? { kind: 'empty' } : state;
  }
  if (event.kind === 'back') {
    const { recordId, epoch, offers } = draft;
    return pending({ recordId, epoch, offers });
  }
  if (event.kind === 'edit' && draft.offers[event.index]) {
    const choices = draft.choices.map((choice, i) => i === event.index ? event.choice : choice);
    return { kind: 'reviewing', draft: { ...draft, choices } };
  }
  // Enter saving before starting the async write. Only a matching reply can return the draft.
  if (event.kind === 'save') return { kind: 'saving', draft, requestId: event.requestId };
  return state;
}

type Write = NonNullable<ReturnType<typeof recordMedicineWrite>>;
type Resolution = { offer: Offer; action: FileMedicationDecision['action']; write?: Write };

function prepare({ choices, offers }: Draft): Resolution[] | Problem {
  if (choices.length !== offers.length) return { code: 'invalid' };
  const resolved: Resolution[] = [];
  const answered = new Set<string>();
  for (const [i, choice] of choices.entries()) {
    const offer = offers[i];
    if (!offer) throw new Error('Review choice needs an offer');
    const { key, drugs } = offer;
    if (choice.kind === 'untouched') continue;
    if (choice.kind === 'dismiss' || choice.kind === 'remove') {
      resolved.push({ offer, action: choice.kind === 'dismiss' ? 'dismissed' : 'removed' });
      continue;
    }
    if (answered.has(key)) return { code: 'duplicate', index: i };
    if (choice.kind === 'chooseForm') return { code: 'form', index: i };
    answered.add(key);
    if (offer.kind === 'stop' && choice.kind === 'keep') {
      resolved.push({ offer, action: 'kept' });
      continue;
    }
    if (offer.kind === 'stop' && choice.kind === 'stop') {
      const write = recordMedicineWrite({ key, status: 'notTaking', drug: null, dose: null });
      if (!write) return { code: 'invalid' };
      resolved.push({ offer, write, action: 'stopped' });
      continue;
    }
    if (offer.kind !== 'taking' || choice.kind !== 'taking' || !drugs.includes(choice.drug)) return { code: 'invalid' };
    const { drug, dose } = choice;
    const listed = recordMedicineRows([]).find((m) => m.key === key)?.choices.find((c) => c.value === drug)?.doses;
    if (dose === 'unconfirmed' || (dose !== null && !listed?.includes(dose))) return { code: 'dose', index: i };
    const write = recordMedicineWrite({ key, status: 'taking', drug, dose });
    if (!write) return { code: 'invalid' };
    resolved.push({ offer, write, action: 'confirmed' });
  }
  return resolved.length ? resolved : { code: 'empty' };
}

// The caller supplies the live session identity. Validate the whole batch before allocating ids.
export function saveMedicationReview(file: RoadmapFile, draft: Draft, context: ReviewContext) {
  const stale = { ok: false, reason: 'stale', file } as const;
  const live = reviewSnapshot(file, context);
  if (live.recordId !== draft.recordId || live.epoch !== draft.epoch) return stale;
  const resolutions = prepare(draft);
  if (!Array.isArray(resolutions)) return { ok: false, reason: 'invalid', problem: resolutions, file } as const;
  // A newly competing choice in the same class also needs review. Other classes can change independently.
  const affected = new Set(resolutions.map((r) => r.offer.key));
  const visible = (snapshot: Snapshot) => snapshot.offers.filter((o) => affected.has(o.key)).map((o) => stableStringify(o)).sort();
  if (stableStringify(visible(live)) !== stableStringify(visible(draft))) return stale;
  const medicationDecisions = [...file.medicationDecisions];
  let next = file;
  for (const { offer, write, action } of resolutions) {
    if (write) next = saveRecordMedication(next, write, context.now).file;
    for (const externalId of offer.versions) {
      medicationDecisions.push({ id: newId(), createdAt: context.now, externalId, medicationKey: offer.key, action });
    }
  }
  return { ok: true, file: stampUpdatedAt({ ...next, medicationDecisions }, context.now) } as const;
}
