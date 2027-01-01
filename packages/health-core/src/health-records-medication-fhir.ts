import * as z from './zod';
import { clinicalEnvelope, FHIR_ID, meta, quantity } from './health-records-fhir';
import type { FileMedicationRecord as Row } from './medication-record';
import { medicationDigest } from './medication-digest';

const envelope = z.object({ ...clinicalEnvelope, resourceType: z.enum([
  'MedicationOrder', 'MedicationRequest', 'MedicationStatement', 'MedicationDispense',
]) });
const text = z.optional(z.string().check(z.maxLength(4096)));
const number = z.optional(z.number());
const coding = z.object({ system: text, code: text, display: text });
const concept = z.object({ text, coding: z.optional(z.array(coding)) });
const period = z.object({ start: text, end: text });
const range = z.object({ low: z.optional(quantity), high: z.optional(quantity) });
const ratio = z.object({ numerator: z.optional(quantity), denominator: z.optional(quantity) });
const dose = { doseQuantity: z.optional(quantity), doseRange: z.optional(range) };
const timing = z.object({
  code: z.optional(concept), event: z.optional(z.array(z.string().check(z.maxLength(64)))),
  repeat: z.optional(z.object({
    boundsPeriod: z.optional(period), boundsRange: z.optional(range), boundsDuration: z.optional(quantity),
    boundsQuantity: z.optional(quantity), frequency: number, frequencyMax: number, period: number,
    periodMax: number, periodUnits: text, periodUnit: text, count: number, countMax: number,
    duration: number, durationMax: number, durationUnit: text, durationUnits: text,
    dayOfWeek: z.optional(z.array(text)), timeOfDay: z.optional(z.array(text)),
    when: z.optional(z.union([text, z.array(text)])), offset: number,
  })),
});
const instruction = z.object({
  ...dose, quantityQuantity: z.optional(quantity), quantityRange: z.optional(range),
  doseAndRate: z.optional(z.array(z.object({ ...dose, rateQuantity: z.optional(quantity),
    rateRange: z.optional(range), rateRatio: z.optional(ratio) }))),
  patientInstruction: text, additionalInstruction: z.optional(z.array(concept)), additionalInstructions: z.optional(concept),
  maxDosePerPeriod: z.optional(ratio), method: z.optional(concept), site: z.optional(concept),
  timing: z.optional(timing), text, route: z.optional(concept),
  asNeededBoolean: z.optional(z.boolean()), asNeededCodeableConcept: z.optional(concept),
});
const contained = z.object({
  resourceType: text, id: text, code: z.optional(concept),
  product: z.optional(z.object({ ingredient: z.optional(z.array(z.object({ amount: z.optional(ratio) }))) })),
  ingredient: z.optional(z.array(z.object({ strength: z.optional(ratio) }))),
});
const resource = z.object({
  resourceType: envelope.shape.resourceType, id: z.string().check(z.regex(FHIR_ID)), meta: z.optional(meta),
  status: text, medicationCodeableConcept: z.optional(concept),
  medicationReference: z.optional(z.object({ reference: text, display: text })),
  contained: z.optional(z.array(contained)),
  effectiveDateTime: text, effectivePeriod: z.optional(period), dateAsserted: text, dateWritten: text,
  dateEnded: text, authoredOn: text, dispenseRequest: z.optional(z.object({ validityPeriod: z.optional(period) })),
  whenHandedOver: text, whenPrepared: text, intent: text, wasNotTaken: z.optional(z.boolean()),
  doNotPerform: z.optional(z.boolean()), dosage: z.optional(z.array(instruction)),
  dosageInstruction: z.optional(z.array(instruction)),
});

// Replace controls with spaces so a break between two words cannot create a new drug name.
const clean = (s?: string) => s?.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() || null;

// Only walk the whitelisted, depth-bounded Zod output. Preserve array indices even for sparse instructions.
function details(value: unknown, path = ''): Row['dates'] {
  if (Array.isArray(value)) return value.flatMap((v, i) => details(v, path + '[' + i + ']'));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, item]) => {
    const child = path ? path + '.' + key : key;
    const kept = details(item, child);
    // An empty concept or control-only text still signals that directions were supplied.
    if (!kept.length && /^(patientInstruction|additionalInstructions?|maxDosePerPeriod|method|site)$/.test(key)) {
      return [{ path: child + '.unreadable', value: true }];
    }
    return kept;
  });
  const scalar = typeof value === 'string' ? clean(value) : value;
  return typeof scalar === 'number' || typeof scalar === 'boolean' || typeof scalar === 'string' ? [{ path, value: scalar }] : [];
}

// Bound work before Zod validates individual items. Only descend through fields that can contain repeated details.
const detailLimit = 64;
const repeated = new Set(['coding', 'contained', 'ingredient', 'dosage', 'dosageInstruction', 'doseAndRate',
  'additionalInstruction', 'event', 'dayOfWeek', 'timeOfDay', 'when']);
const nested = new Set(['medicationCodeableConcept', 'product', 'code', 'timing', 'repeat', 'route',
  'asNeededCodeableConcept', 'additionalInstructions', 'method', 'site']);
function limitDetails(input: unknown, depth = 0): number {
  if (!input || typeof input !== 'object' || depth > 6) return 0;
  let skipped = 0;
  for (const [key, value] of Object.entries(input)) {
    if (repeated.has(key) && Array.isArray(value)) {
      if (value.length > detailLimit) {
        skipped += value.length - detailLimit;
        value.length = detailLimit;
      }
      for (const item of value) skipped += limitDetails(item, depth + 1);
    } else if (nested.has(key)) skipped += limitDetails(value, depth + 1);
  }
  return skipped;
}

export function parseMedication(raw: unknown, now: string, epoch: number): Row | null {
  const parsed = envelope.safeParse(raw);
  if (!parsed.success) return null;
  const { sourceId, resourceType, fhirVersion, json } = parsed.data;
  const r4 = fhirVersion.startsWith('4.');
  if (!sourceId.trim() || /[\p{Cc}\p{Cf}]/u.test(sourceId)
    || resourceType === (r4 ? 'MedicationOrder' : 'MedicationRequest')) return null;
  let input: unknown;
  try { input = JSON.parse(json); } catch { return null; }
  const skipped = limitDetails(input);
  const result = resource.safeParse(input);
  if (!result.success || result.data.resourceType !== resourceType) return null;
  const r = result.data;
  const ref = r.medicationReference?.reference;
  const matches = ref?.startsWith('#') && FHIR_ID.test(ref.slice(1))
    ? r.contained?.flatMap((item, index) => item.id === ref.slice(1) ? [{ item, index }] : []) : [];
  const local = matches?.length === 1 && matches[0]?.item.resourceType === 'Medication' ? matches[0] : null;
  const concepts = [r.medicationCodeableConcept, local?.item.code];
  const codes = concepts.flatMap((c) => (c?.coding ?? []).map((v) => ({
    system: clean(v.system), code: clean(v.code), display: clean(v.display),
  })));
  const displayName = concepts.map((c) => clean(c?.text) || c?.coding?.map((v) => clean(v.display)).find(Boolean))
    .find(Boolean) ?? clean(r.medicationReference?.display);
  const statement = resourceType === 'MedicationStatement';
  const dispense = resourceType === 'MedicationDispense';
  const dates = details(statement
    ? { effectiveDateTime: r.effectiveDateTime, effectivePeriod: r.effectivePeriod, dateAsserted: r.dateAsserted }
    : dispense ? { whenHandedOver: r.whenHandedOver, whenPrepared: r.whenPrepared }
    : { ...(r4 ? { authoredOn: r.authoredOn } : { dateWritten: r.dateWritten, dateEnded: r.dateEnded }), dispenseRequest: r.dispenseRequest });
  const instructions = statement ? r.dosage : r.dosageInstruction;
  // A version-mismatched dose must never disappear and look like absent directions.
  if (instructions?.some((d) => {
    const legacyStatement = d.quantityQuantity || d.quantityRange;
    const legacyOrder = d.doseQuantity || d.doseRange;
    return r4 ? legacyStatement || legacyOrder : d.doseAndRate || (statement ? legacyOrder : legacyStatement);
  })) return null;
  const directions = details(instructions, statement ? 'dosage' : 'dosageInstruction');
  // Missing instructions must never look like permission to suggest the strength.
  if (skipped) directions.push({ path: 'skippedDetail', value: skipped });
  if (local) directions.push(...details(r4 ? { ingredient: local.item.ingredient } : { product: local.item.product },
    'contained[' + local.index + ']'));
  const qualifiers = details({ wasNotTaken: r.wasNotTaken, doNotPerform: r.doNotPerform, intent: r.intent });
  qualifiers.push(...directions.filter((d) => d.path.includes('.route.')));
  const providerStatus = clean(r.status);
  const content = { fhirVersion, providerStatus, displayName, codes, dates, directions, qualifiers };
  const lastUpdated = clean(r.meta?.lastUpdated), versionId = clean(r.meta?.versionId);
  const externalId = medicationDigest([[sourceId, resourceType, r.id], [lastUpdated, versionId, content]]);
  return {
    ...content, sourceId, resourceType, fhirId: r.id, lastUpdated, versionId, externalId,
    id: medicationDigest(['medicationRecords', epoch, externalId]), source: 'health_records',
    createdAt: now, correctsId: null, status: providerStatus === 'entered-in-error' ? 'entered-in-error' : 'active',
  };
}
