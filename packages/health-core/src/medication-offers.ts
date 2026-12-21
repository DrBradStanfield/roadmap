import { current, histories, instant, latest, medicationList, succeeds } from './health-records-medications';
import { isOrder, stopBlockers, targets, type Target } from './medication-recognition';
import { recordMedicineRows } from './record-medicine-rows';
import { localDay, stampInstant } from './record-time';
import type { FileMedicationRecord as Row, RoadmapFile } from './roadmap-file';
import { ESCALATION_KEY_OF } from './upsert-schemas';

export interface ReviewContext { recordId: string; now: string; incomplete: boolean }
export interface Offer extends Target {
  kind: 'taking' | 'stop';
  versions: string[];
  answers: RoadmapFile['medications'];
  records: Row[];
}

function stopDate(r: Row) {
  if (r.providerStatus !== 'stopped' || r.resourceType === 'MedicationDispense') return null;
  const end = r.dates.find((d) => d.path === 'dateEnded' || d.path === 'effectivePeriod.end');
  return end ? String(end.value) : null;
}

function stopTime(r: Row): number {
  if (r.providerStatus === 'entered-in-error') return instant(r.lastUpdated);
  const date = stopDate(r);
  if (!date || !/^\d{4}-\d\d-\d\d$/.test(date)) return instant(date);
  return stampInstant(date);
}

// A day-only stop covers the whole local day it names; a stop with a time is compared as an instant.
function stopAppliesToAnswer(r: Row, updatedAt: string, now: string) {
  const date = stopDate(r);
  const answer = stampInstant(updatedAt);
  const stop = stopTime(r);
  if (!Number.isFinite(answer) || !Number.isFinite(stop)) return false;
  if (date && /^\d{4}-\d\d-\d\d$/.test(date)) return localDay(now) >= date && localDay(new Date(answer)) <= date;
  return stop <= stampInstant(now) && stop > answer;
}

const targetKey = (t: Target) => JSON.stringify([t.key, t.drugs, t.dose]);
const material = (t: Target) => JSON.stringify([targetKey(t), t.ingredient]);

// A renewal's order is established by provider dates. Merge can change createdAt on a
// duplicate, so using import time here could reopen a decision on another device.
function evidenceTime(r: Row) {
  const date = r.dates.find((d) => ['authoredOn', 'dateWritten', 'effectivePeriod.start'].includes(d.path));
  return Number.isFinite(stopTime(r)) ? stopTime(r) : date ? stampInstant(date.value) : instant(r.lastUpdated);
}

function memory(file: RoadmapFile, now: string) {
  const groups = histories(file.medicationRecords);
  const byVersion = new Map(groups.flatMap((group) => group.map((v) => [v.externalId, { group, v }] as const)));
  const resolved = groups.flatMap((g) => {
    const heads = latest(g);
    return heads.length === 1 ? heads : [];
  });
  const cache = new Map<string, Target[]>();
  const matches = (v: Row) => {
    const saved = cache.get(v.externalId);
    if (saved) return saved;
    const found = targets(v);
    cache.set(v.externalId, found);
    return found;
  };
  const currentOrders = resolved.filter((v) => isOrder(v) && current(v, now));
  // Compare what the person saw, ignoring subsequent file tombstones. An intervening
  // change ends the run even when a later order returns to the original strength.
  return (row: Row, target: Target, taking: boolean) => {
    const signature = material(target);
    return file.medicationDecisions.some((decision) => {
      if (decision.medicationKey !== target.key) return false;
      if (decision.externalId === row.externalId) return true;
      const held = byVersion.get(decision.externalId);
      if (!held) return false;
      const { group, v: anchor } = held;
      const prior = latest(group.filter((v) => v.displayName && succeeds(anchor, v)));
      const context = !anchor.displayName && anchor.providerStatus === 'entered-in-error' && prior.length === 1 ? prior[0] : anchor;
      if (!matches(context).some((t) => material(t) === signature) ||
        current({ ...anchor, status: 'active' }, decision.createdAt) !== taking) return false;
      const equivalent = (v: Row) => matches(v).some((t) => material(t) === signature);
      // A sibling order can carry the same treatment through retirement of this order.
      // A reinstatement on this identity cannot itself bridge its own earlier stop.
      // It must already have been in place when this order stopped: a later restart is a return, not a bridge.
      const covered = (at: number) => currentOrders.some((s) => !group.includes(s) && equivalent(s)
        && (!Number.isFinite(at) || evidenceTime(s) <= at));
      const changed = (v: Row) => {
        if (v.resourceType === 'MedicationDispense') return false;
        if (current({ ...v, status: 'active' }, now)) return !taking || !equivalent(v);
        // Expiry limits the order's validity without establishing a break in treatment.
        if (v.providerStatus === 'active' && v.dates.some((d) => d.path === 'dispenseRequest.validityPeriod.end')) return !equivalent(v);
        return taking && !covered(stopTime(v));
      };
      if (group.some((v) => succeeds(v, anchor) && changed(v))) return false;
      const start = evidenceTime(anchor), end = evidenceTime(row);
      // Across identities only a dated intervening event establishes the order of changes.
      return !resolved.some((v) => {
        if (group.includes(v) || v.resourceType === 'MedicationDispense') return false;
        const at = evidenceTime(v);
        if (!(at > start && at < end)) return false;
        if (isOrder(v) && current(v, now)) return matches(v).some((t) => t.key === target.key) && changed(v);
        return taking && Number.isFinite(stopTime(v)) && equivalent(v);
      });
    });
  };
}

export function medicationOffers(file: RoadmapFile, { now, incomplete }: ReviewContext): Offer[] {
  const list = medicationList(file, now);
  const active = list.current.flat();
  const past = list.past.flat();
  const blockers = new Set([...active, ...past.filter(l => l.unclear)].flatMap(l => stopBlockers(l.context)));
  const answers = recordMedicineRows(file.medications);
  const remembered = memory(file, now);
  // Current rows run first so dismissing the replacement can reveal the stop on the next refresh.
  const takingClasses = new Set<string>();
  const offers = new Map<string, Offer>();
  for (const line of [...active, ...past]) {
    const { row, context, unclear, current: taking } = line;
    if ((!taking && incomplete) || unclear || (taking && !isOrder(row))) continue;
    if (!taking && row.status !== 'active' && !line.withdrawn) continue;
    if (!taking && context.qualifiers.some((q) => q.path === 'intent' ? q.value !== 'order'
      : ['doNotPerform', 'wasNotTaken'].includes(q.path) && q.value === true)) continue;
    for (const target of targets(context)) {
      const { key, drugs, dose } = target;
      const held = answers.find((m) => m.key === key);
      const answer = file.medications.find((m) => m.medicationKey === key);
      const matches = held?.drug && drugs.length === 1 && drugs[0] === held.drug;
      if (taking) {
        // Skipped only when no dose is SAVED: a saved dose that reads as none still gets the record's dose (US-67 AC9).
        if (matches && (dose == null || answer?.doseValue == null || (dose === held.dose && answer.doseUnit === 'mg'))) continue;
      } else if (takingClasses.has(key) || !matches || blockers.has(drugs[0]) ||
        !answer || !stopAppliesToAnswer(row, answer.updatedAt, now)) continue;
      if (remembered(row, target, taking)) continue;
      if (taking) takingClasses.add(key);
      const kind = taking ? 'taking' : 'stop';
      const id = kind + (taking ? targetKey(target) : key);
      const reset = key === 'statin' || key === 'glp1' ? ESCALATION_KEY_OF[key] : null;
      const offer = offers.get(id) ?? {
        ...target, kind, versions: [], records: [],
        answers: file.medications.filter((m) => m.medicationKey === key || m.medicationKey === reset),
      };
      offer.versions.push(row.externalId);
      offer.records.push(row);
      offers.set(id, offer);
    }
  }
  return [...offers.values()];
}
