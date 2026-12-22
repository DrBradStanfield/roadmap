import * as z from './zod';
import type { ClinicalRecordInput } from './health-records-import';

// Apple sends DSTU2 (1.0.x) and R4 (4.0.x).
const FHIR_VERSIONS = /^(1\.0|4\.0)\.\d+$/;
// FHIR ids exclude #, so the first # in externalId ends the identity.
export const FHIR_ID = /^[A-Za-z0-9\-.]{1,64}$/;
// HealthKit can hand over a contained Observation as its own record
// with id DiagnosticReport/<report id>#<result id>.
const FROM_PANEL = /^DiagnosticReport\/([A-Za-z0-9\-.]{1,64})#([A-Za-z0-9\-.]{1,64})$/;
// Bound the provider's external text before parsing.
const MAX_JSON = 1_000_000;

export const clinicalEnvelope = {
  sourceId: z.string().check(z.minLength(1), z.maxLength(512), z.refine((s) => !s.includes('#'))),
  fhirVersion: z.string().check(z.regex(FHIR_VERSIONS)),
  json: z.string().check(z.maxLength(MAX_JSON)),
};
const input = z.object({ ...clinicalEnvelope, resourceType: z.enum(['Observation', 'DiagnosticReport']) });

export const quantity = z.object({
  value: z.optional(z.number()),
  unit: z.optional(z.string().check(z.maxLength(100))),
  code: z.optional(z.string().check(z.maxLength(100))),
  system: z.optional(z.string().check(z.maxLength(500))),
  // R4 adds 'ad' (sufficient to achieve), which is no bound.
  comparator: z.optional(z.string().check(z.maxLength(4))),
});

export const meta = z.object({ versionId: z.optional(z.string().check(z.maxLength(64))), lastUpdated: z.optional(z.string().check(z.maxLength(64))) });
// An unreadable date stays present as '' so the result is undated, never re-dated.
// JSON null is absent and allows the next date.
const absentIfNull = <T extends z.ZodMiniType>(schema: T) =>
  z.pipe(z.transform<unknown, unknown>((v) => v ?? undefined), z.optional(schema));
const date = absentIfNull(z.catch(z.string().check(z.maxLength(64)), ''));
// The period start is the draw.
const period = absentIfNull(z.catch(z.object({ start: date }), { start: '' }));

const observation = z.object({
  resourceType: z.literal('Observation'),
  id: z.string().check(z.regex(FHIR_ID)),
  meta: z.catch(z.optional(meta), undefined),
  status: z.string().check(z.maxLength(32)),
  code: z.object({ coding: z.optional(z.array(z.object({ system: z.optional(z.string()), code: z.optional(z.string()) }))) }),
  valueQuantity: z.optional(quantity),
  effectiveDateTime: date,
  effectivePeriod: period,
  // Apple's sample DSTU2 results carry only the release date.
  issued: date,
  // Drop an unreadable reference range, never the result.
  referenceRange: z.catch(z.optional(z.array(z.object({ low: z.optional(quantity), high: z.optional(quantity) }))), undefined),
});
export type Observation = z.infer<typeof observation>;

// A #id reference names a contained Observation. Never follow outside references.
// One unreadable result must never hide the rest.
const report = z.object({
  resourceType: z.literal('DiagnosticReport'),
  id: z.string().check(z.regex(FHIR_ID)),
  // Reject malformed report metadata. Dropping it would lose the results' version.
  meta: z.optional(meta),
  status: z.string().check(z.maxLength(32)),
  effectiveDateTime: date,
  effectivePeriod: period,
  issued: date,
  contained: z.catch(z.optional(z.array(z.unknown()).check(z.maxLength(10_000))), undefined),
  result: z.catch(z.optional(z.array(z.catch(z.object({ reference: z.optional(z.string().check(z.maxLength(200))) }), {})).check(z.maxLength(10_000))), undefined),
});
type Report = z.infer<typeof report>;

// A report withdrawal applies to every result. Cancelled and registered reports contribute none.
const OVERRIDES = new Set(['entered-in-error', 'cancelled', 'registered']);

function asReported(obs: Observation, rep: Report): Observation {
  return {
    ...obs,
    ...reportDay(obs, rep),
    // FHIR dom-4 forbids meta.versionId and meta.lastUpdated on contained resources.
    // The report's version changes when the lab amends a result.
    meta: rep.meta,
    status: OVERRIDES.has(rep.status) ? rep.status : obs.status,
  };
}

function reportDay(obs: Observation, rep: Report): Partial<Observation> {
  if ((obs.effectiveDateTime ?? obs.effectivePeriod?.start) !== undefined) return {};
  return { effectiveDateTime: rep.effectiveDateTime, effectivePeriod: rep.effectivePeriod, issued: obs.issued ?? rep.issued };
}

function containedById(contained: readonly unknown[]): Map<string, unknown> {
  const inside = new Map<string, unknown>();
  for (const c of contained) {
    const id = (c as { id?: unknown } | null)?.id;
    if (typeof id === 'string' && !inside.has(id)) inside.set(id, c);
  }
  return inside;
}

// A contained id is unique only inside its report.
function reportResults(sourceId: string, json: unknown): Array<{ identity: string; obs: Observation } | { identity: null; obs: null }> {
  const unread = { identity: null, obs: null } as const;
  const rep = report.safeParse(json);
  if (!rep.success || !rep.data.result?.length) return [unread];
  const inside = containedById(rep.data.contained ?? []);
  return rep.data.result.map(({ reference }) => {
    const obs = reference?.startsWith('#') ? observation.safeParse(inside.get(reference.slice(1))) : undefined;
    if (!obs?.success) return unread;
    return { identity: `${sourceId}|DiagnosticReport|${rep.data.id}|${obs.data.id}`, obs: asReported(obs.data, rep.data) };
  });
}

// An unreadable record counts as one unread result.
export function recordResults(raw: ClinicalRecordInput): Array<{ identity: string; obs: Observation } | { identity: null; obs: null }> {
  const unread = { identity: null, obs: null } as const;
  const record = input.safeParse(raw);
  if (!record.success) return [unread];
  let json: unknown;
  try { json = JSON.parse(record.data.json); } catch { return [unread]; }
  const { sourceId, resourceType } = record.data;
  if (resourceType === 'DiagnosticReport') return reportResults(sourceId, json);
  return [observationResult(sourceId, json)];
}

// Keep the same identity whether HealthKit sends the panel or the result alone.
function observationResult(sourceId: string, json: unknown): { identity: string; obs: Observation } | { identity: null; obs: null } {
  const id = (json as { id?: unknown } | null)?.id;
  const split = typeof id === 'string' ? FROM_PANEL.exec(id) : null;
  const obs = observation.safeParse(split ? { ...(json as object), id: split[2] } : json);
  if (!obs.success) return { identity: null, obs: null };
  const identity = split ? `${sourceId}|DiagnosticReport|${split[1]}|${split[2]}` : `${sourceId}|Observation|${obs.data.id}`;
  return { identity, obs: obs.data };
}
