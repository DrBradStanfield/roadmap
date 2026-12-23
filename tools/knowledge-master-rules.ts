
export const EVIDENCE_OPENING = "Brad has not made a video on this topic; this is a summary of the evidence, not his view.";
/** A Current view may hold one uncited scope sentence about what the source does not cover.
 * Keep its shape fixed so it can carry no advice. */
export const SCOPE_SENTENCE = /^(?:(?:The|Brad's) (?:video|post) (?:discusses|is about) [a-z]+(?: [a-z]+)?; )?(?:Brad|[Hh]e) has not spoken about ([a-z]+(?: (?!specifically\.|itself\.)[a-z]+)?)(?: specifically| itself)?\.$/;
export const isScope = (sn: string, handle: string) => { const t = SCOPE_SENTENCE.exec(sn)?.[1]; const h = t?.replace(/ /g, "-"); return !!h && (handle === h || handle.startsWith(`${h}-`)); };

const EXCEPTION_CHECKS = ["AC2", "AC4", "AC7"];
export function validateExceptions(x: unknown): string[] {
  if (!Array.isArray(x)) return ["exceptions file must be a JSON array"];
  const e: string[] = [];
  x.forEach((v, i) => {
    const r = (v ?? {}) as Record<string, unknown>;
    if (!EXCEPTION_CHECKS.includes(r.check as string)) e.push(`[${i}].check must be one of ${EXCEPTION_CHECKS.join("|")}`);
    for (const k of ["handle", "match", "reason", "date"]) if (typeof r[k] !== "string" || !(r[k] as string).trim()) e.push(`[${i}].${k} must be a non-empty string`);
    if (r.by !== "orchestrator" && r.by !== "Brad") e.push(`[${i}].by must be "orchestrator" or "Brad"`);
  });
  return e;
}
