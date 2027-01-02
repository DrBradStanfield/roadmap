// Never edit a report after the first write, even to append.
// Corrections go in sibling <handle>.addendum-<N>.json files, starting at 1 with no gaps.
// An unchanged list item is not rechecked when its inherited comparator changes.
// Identical items under different comparators resolve to the first occurrence.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { EVIDENCE_OPENING, isScope, validateExceptions } from "./knowledge-master-rules";
import { normChars, tokenCounts, tokenise, unescapeMd } from "./knowledge-tokenise";
import { GUIDANCE, HEDGES, VIEW_HEADING, cleanSentence, clip, duplicateKeys, fmValue, guideErrors, jsonOf, keySafetyErrors, masterKeyError, normQuote, productMentions, quoteSource, sentences, sha256, splitFrontmatter, squash, totalIn } from "./knowledge-batch-check-text";
import type { Ctx, Exception, Options, Result, Row } from "./knowledge-batch-check-report";
import { Check, DIR_FOR, REPORT_SCHEMA, exampleReport, git, gitShow, loadCtx, readOpt } from "./knowledge-batch-check-report";
import type { PrimaryId, RawSet } from "./knowledge-batch-check-sources";
import { MASTER_RAW, bradLink, checkAc7, guideHosts, loadRaw, verifyIds } from "./knowledge-batch-check-sources";
import { checkAc2, checkAc3, checkAc4, hasQuote, pairTokenChanges } from "./knowledge-batch-check-numbers";
export { normChars, tokenCounts, tokenise, unescapeMd };
export { validateExceptions };
export { BULLET_LINE, EMERGENCY_LINE, GUIDE_SECTIONS, GUIDE_SOURCE_NAMES, MAX_GUIDE_CHARS, MAX_KEY_POINTS_CHARS, PRODUCT_NAMES, SOURCE_NAMES, VIEW_HEADING, cleanSentence, duplicateKeys, fmValue, guideErrors, headings, isGuideText, keySafetyErrors, masterKeyError, normQuote, productMentions, sentences, sha256, splitFrontmatter, validDate } from "./knowledge-batch-check-text";
export type { Entry, Exception, Options, Report, Result, Row, Status } from "./knowledge-batch-check-report";
export { ADDENDUM_VOID, REPORT_SCHEMA, applyAddenda, exampleReport, validateReport } from "./knowledge-batch-check-report";

const MASTER_INDEX_KEYS = ["reviewed", "topics", "router"];
const MASTER_FRONT: Record<string, string[]> = { reference: ["reviewed", "sources"], video: ["topics", "router"] };

function checkMasterFront(c: Ctx, bf: string, nf: string, corrections: Map<string, string>, ac1: Check) {
  const keys = MASTER_FRONT[c.type ?? ""] ?? [];
  for (const k of duplicateKeys(nf)) ac1.fails.push(`${c.rel}: frontmatter key ${k} appears more than once`);
  const rest = (f: string) => f.split(/\r?\n/).filter((l) => l && l !== "---" && ![...keys, "summary"].some((k) => l.startsWith(`${k}:`))).join("\n");
  if (rest(bf) !== rest(nf)) ac1.fails.push(`${c.rel}: frontmatter differs beyond the summary line and the master keys (${keys.join(", ") || "none for this type"})`);
  const summaryOf = (f: string) => {
    const v = fmValue(f, "summary") ?? "";
    return (jsonOf(v) as string | undefined) ?? v.replace(/^'|'$/g, "");
  };
  const want = corrections.get(c.handle);
  if (squash(summaryOf(nf)) !== squash(summaryOf(bf)) && (want === undefined || squash(summaryOf(nf)) !== squash(want))) {
    ac1.fails.push(`${c.rel}: summary line differs from proposed_summary_correction${want === undefined ? " (none proposed)" : ""}`);
  }
  for (const k of keys) {
    const v = fmValue(nf, k);
    const err = v === null ? null : masterKeyError(k, v);
    if (err) ac1.fails.push(`${c.rel}: ${k}: ${err}`);
  }
  const has = (k: string) => fmValue(nf, k) !== null;
  if (c.type === "reference" && has("reviewed") !== has("sources")) ac1.fails.push(`${c.rel}: reviewed and sources go together (a master needs both)`);
  if (c.type !== "reference" && has("router") && !has("topics")) ac1.fails.push(`${c.rel}: router: hidden needs topics`);
}

function checkMasterBody(c: Ctx, m: Check, raw: RawSet | null, isPost: (h: string) => boolean, keyPoints?: boolean) {
  if (c.type !== "reference" || c.newText === null) return;
  if (keyPoints) for (const e of keySafetyErrors(c.newBody)) m.fails.push(`${c.handle}: ${e}`);
  const front = splitFrontmatter(c.newText).front;
  for (const k of ["reviewed", "sources"]) if (fmValue(front, k) === null) m.fails.push(`${c.handle}: a master needs ${k} in its frontmatter`);
  const secs: { line: string; text: string[] }[] = [];
  let fence = false;
  for (const line of c.newBody.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) fence = !fence;
    if (!fence && /^#{1,2}\s/.test(line)) secs.push({ line, text: [] }); else secs.at(-1)?.text.push(line);
  }
  const views = secs.filter((s) => VIEW_HEADING.test(s.line));
  if (views.length !== 1) m.fails.push(`${c.handle}: needs exactly one of "## Current view (reviewed …)" or "## Current evidence position" (found ${views.length})`);
  const view = views.length === 1 ? views[0] : null, isView = !!view && !!VIEW_HEADING.exec(view.line)![1];
  const said = view ? sentences(view.text.join("\n")) : [];
  if (view && !said.length) m.fails.push(`${c.handle}: "${view.line.replace(/^##\s+/, "")}" is empty`);
  if (view && !isView && said.length && squash(said[0]) !== EVIDENCE_OPENING) m.fails.push(`${c.handle}: a Current evidence position must open with "${EVIDENCE_OPENING}"`);
  const postsIn = (sn: string) => [...sn.matchAll(/\]\(([^)\s]+)\)/g)].map(([, u]) => bradLink(u)?.[1]?.toLowerCase()).filter((h): h is string => !!h);
  const verified = (sn: string) => (c.rep?.current_view_basis ?? []).filter((b) => !b.void).flatMap((b) => {
    const named = cleanSentence(String(b.sentence ?? "")) === sn ? quoteSource(String(b.quote ?? "")) : null;
    const x = named && !(named.kind === "POSITION" && named.rel.startsWith("docs/blog/")) ? raw?.extras.find((e) => e.repoRel === named.rel) : undefined;
    const q = normQuote(named?.text ?? "");
    return x && !(q.length < 30 && q.split(" ").length < 6) && hasQuote(x.norm, q) ? [named!] : [];
  });
  const supported = (sn: string) => {
    const v = verified(sn);
    return postsIn(sn).some((h) => isPost(h) && v.some((n) => n.kind === "POST" && n.rel === `docs/blog/${h}.md`)) ||
      (GUIDANCE.test(sn) && v.some((n) => n.kind === "POSITION"));
  };
  for (const [, u] of c.newBody.matchAll(/\]\(([^)\s]+)\)/g)) if (!/^[a-z]+:/i.test(u) && MASTER_RAW.test(u)) m.fails.push(`${c.handle}: the body links a repo file (${u}); cite a position as "(Brad's current guidance, <D Mon YYYY>)"`);
  const scope = isView ? said.filter((sn) => !supported(sn) && isScope(sn, c.handle)) : [];
  if (scope.length > 1) m.fails.push(`${c.handle}: a Current view holds more than one uncited scope sentence: ${clip(scope[1], 100)}`);
  if (scope.length && said.every((sn) => scope.includes(sn))) m.fails.push(`${c.handle}: a Current view holds only a scope sentence`);
  if (isView) for (const sn of said) if (!supported(sn) && sn !== scope[0]) m.fails.push(`${c.handle}: Current view sentence has no current_view_basis entry for this exact sentence with a verbatim POST:<the linked post>: or POSITION:<path>: quote (6 words or 30 characters): ${clip(sn, 100)}`);
  if (view && !isView) for (const sn of said) if (postsIn(sn).length || /\(Brad['’]s current guidance/.test(sn)) m.fails.push(`${c.handle}: a Current evidence position cites Brad (a post link or his current guidance): ${clip(sn, 100)}`);
  const videos = secs.filter((s) => /^##\s+Brad['’]s videos on this topic\s*$/.test(s.line));
  if (videos.length !== 1) { m.fails.push(`${c.handle}: needs one "## Brad's videos on this topic" section (found ${videos.length})`); return; }
  const text = videos[0].text.join("\n").trim(), none = /^none yet\.$/i.test(text);
  if (!text || /^none\.?$/i.test(text)) m.fails.push(`${c.handle}: "Brad's videos on this topic" ${text ? "says None" : "is empty"} (write "None yet." if there are none)`);
  else if (view && !isView && !none) m.fails.push(`${c.handle}: a Current evidence position says Brad has no video, but "Brad's videos on this topic" lists some`);
  else if (isView && none && said.some((sn) => postsIn(sn).length)) m.fails.push(`${c.handle}: "Brad's videos on this topic" says None yet, but the Current view cites a post`);
}

function checkAc1(o: Options, base: string, ctxs: Ctx[], ac1: Check) {
  const batch = new Set(o.handles);
  const corrections = new Map(ctxs.filter((c) => c.rep?.proposed_summary_correction != null).map((c) => [c.handle, c.rep!.proposed_summary_correction!]));
  const idxRel = "docs/blog/index.json";
  const idxBase = gitShow(o.root, base, idxRel), idxNew = readOpt(join(o.root, idxRel));
  if (idxBase === idxNew) ac1.infos.push(`${idxRel} byte-identical to ${base}`);
  else {
    try {
      const key = (t: string | null) => new Map((JSON.parse(t ?? "[]") as Record<string, unknown>[]).map((e) => [e.handle as string, e]));
      const a = key(idxBase), b = key(idxNew);
      for (const h of new Set([...a.keys(), ...b.keys()])) {
        const x = a.get(h), y = b.get(h);
        if (JSON.stringify(x) === JSON.stringify(y)) continue;
        if (o.guides && batch.has(h) && y?.type === "guideline" && y.kind === "condition") { ac1.infos.push(`allowed guide entry: ${h}`); continue; }
        const free = o.masters ? ["summary", ...MASTER_INDEX_KEYS] : ["summary"];
        const summaryMoved = JSON.stringify(x?.summary) !== JSON.stringify(y?.summary);
        const ok = batch.has(h) && (corrections.has(h) || (o.masters && !summaryMoved)) && x && y &&
          Object.keys({ ...x, ...y }).every((k) => free.includes(k) || JSON.stringify(x[k]) === JSON.stringify(y[k]));
        if (ok && corrections.has(h) && summaryMoved && squash(String(y.summary ?? "")) !== squash(corrections.get(h)!)) ac1.fails.push(`${idxRel}: index.json summary for "${h}" differs from proposed_summary_correction`);
        else if (ok) ac1.infos.push(`allowed summary correction: ${h}`);
        else ac1.fails.push(`${idxRel}: ${!x ? "entry added" : !y ? "entry removed" : "entry changed"} for "${h}"${batch.has(h) ? " (no proposed_summary_correction, or fields beyond summary changed)" : " (not in batch)"}`);
      }
      if (!ac1.fails.length && !ac1.infos.length) ac1.warns.push(`${idxRel} bytes differ but every entry is equal (formatting only)`);
    } catch (e) { ac1.fails.push(`${idxRel}: cannot parse: ${(e as Error).message}`); }
  }
  const catRel = "docs/blog/categories.json";
  const catBase = gitShow(o.root, base, catRel), catNew = readOpt(join(o.root, catRel));
  if (catBase !== null || catNew !== null) {
    if (catBase !== catNew) ac1.fails.push(`${catRel} differs from ${base}`);
    else ac1.infos.push(`${catRel} byte-identical`);
  }
  for (const c of ctxs) {
    if (c.baseText === null || c.newText === null) continue;
    const bf = splitFrontmatter(c.baseText).front, nf = splitFrontmatter(c.newText).front;
    if (o.guides) continue;
    if (o.masters) { checkMasterFront(c, bf, nf, corrections, ac1); continue; }
    const noSummary = (f: string) => f.split(/\r?\n/).filter((l) => !/^summary:/.test(l)).join("\n");
    if (corrections.has(c.handle)) {
      if (noSummary(bf) !== noSummary(nf)) ac1.fails.push(`${c.rel}: frontmatter differs beyond the summary line`);
      const summaryOf = (f: string) => {
        const v = /^summary:\s*(.*)$/m.exec(f)?.[1]?.trim() ?? "";
        try { return v.startsWith('"') ? (JSON.parse(v) as string) : v.replace(/^'|'$/g, ""); } catch { return v; }
      };
      // A frozen summary can wait for the orchestrator to apply the correction.
      if (squash(summaryOf(nf)) !== squash(summaryOf(bf)) && squash(summaryOf(nf)) !== squash(c.rep!.proposed_summary_correction!)) ac1.fails.push(`${c.rel}: summary line differs from proposed_summary_correction`);
    } else if (bf !== nf) ac1.fails.push(`${c.rel}: frontmatter changed and no proposed_summary_correction`);
  }
}

export function runBatch(o: Options): { results: Result[]; rows: Row[]; baseSha: string } {
  const base = o.base;
  const baseSha = git(o.root, ["rev-parse", base]).trim();
  const ac1 = new Check("AC1", "index.json and categories.json unchanged (except approved summary corrections)");
  const ac2 = new Check("AC2", "raw fidelity of every new number token");
  const ac3 = new Check("AC3", "hedging held; hardening words listed");
  const ac4 = new Check("AC4", "deleted sentences justified; headings kept");
  const ac6 = new Check("AC6", "diff touches only batch files");
  const ac7 = new Check("AC7", "grokipedia, products, references, banned phrases");
  const master = new Check("MASTER", "topic-master sections (Current view or evidence position, Brad's videos)");
  const guide = new Check("GUIDE", "condition-guide keys, cap, template sections and emergency line");
  const rows: Row[] = [];
  let index = new Map<string, { type?: string }>();
  try {
    index = new Map((JSON.parse(readOpt(join(o.root, "docs/blog/index.json")) ?? "[]") as { handle: string; type?: string }[]).map((e) => [e.handle, e]));
  } catch {  }
  const ctxs = o.handles.map((h) => loadCtx(o, base, h, ac2, index));
  const isPost = (h: string) => index.has(h) && !index.get(h)!.type; // A video post has no type.
  const ids = new Map<string, PrimaryId & { handle: string }>();

  checkAc1(o, base, ctxs, ac1);
  for (const c of ctxs) {
    const newTokens = tokenCounts(c.newBody), baseTokens = tokenCounts(c.baseBody);
    const added = [...newTokens].filter(([t, n]) => n > (baseTokens.get(t) ?? 0)).map(([t]) => t);
    const hedgeBefore = totalIn(c.baseBody, HEDGES), hedgeAfter = totalIn(c.newBody, HEDGES);
    let quoted = 0, deleted = 0;
    const raw = c.rep ? loadRaw(c.rep, o, `${c.handle}:`, ac2, isPost) : null;
    if (c.newText !== null) {
      if (c.rep && raw) quoted = checkAc2(c, added, ac2, raw, c.baseText !== null ? pairTokenChanges(c) : { pairs: new Map(), orphans: [] });
      if (o.masters) checkMasterBody(c, master, raw, isPost, o.keySafetyPoints);
      if (o.guides) for (const e of c.type === "guideline" ? guideErrors(c.newText) : ["not a guideline"]) guide.fails.push(`${c.handle}: ${e}`);
      checkAc3(c, hedgeBefore, hedgeAfter, ac3);
      if (c.baseText !== null) deleted = checkAc4(c, ac4);
      checkAc7(c, ac7, raw ? raw.abstracts : [], ids, o.masters || o.guides ? isPost : undefined, o.guides ? guideHosts(c.newText) : undefined);
    }
    rows.push({ handle: c.handle, type: c.type ?? "?", file: c.rel, rawRel: raw?.main?.rel ?? "-", rawSha: c.rep?.raw_sha256 ?? "-",
      bodySha: sha256(c.newBody), tokensNew: added.length, quoted, deleted, hedgeBefore, hedgeAfter,
      productsBefore: productMentions(c.baseBody), productsAfter: productMentions(c.newBody), reportFiles: c.reportFiles });
  }

  if (o.checkIds) verifyIds(ids, o, ac7);

  const changed = new Set([
    ...git(o.root, ["diff", "--name-only", "--no-renames", base]).split("\n"),
    ...git(o.root, ["ls-files", "--others", "--exclude-standard"]).split("\n"),
  ].filter(Boolean));
  const allowed = new Set<string>(o.outRel ? [o.outRel] : []);
  if (o.masters || o.guides) {
    allowed.add(`docs/knowledge-refresh/${o.batch}-notes.md`);
    // A run must not pass on exceptions written after it started.
    const exRel = `docs/knowledge-refresh/exceptions-${o.batch}.json`;
    if (!git(o.root, ["status", "--porcelain", "--", exRel]).trim()) allowed.add(exRel);
  }
  if (!ac1.fails.length) { allowed.add("docs/blog/index.json"); allowed.add("docs/blog/categories.json"); }
  for (const c of ctxs) {
    const mine = (c.type ? [DIR_FOR[c.type]] : ["blog", "guideline"]).map((d) => `docs/${d}/${c.handle}.md`);
    mine.forEach((f) => allowed.add(f));
    if (!mine.some((f) => changed.has(f))) ac6.fails.push(`nothing to check for ${c.handle}: the diff against ${base} touches none of its files`);
  }
  for (const f of changed) {
    if (!allowed.has(f)) ac6.fails.push(`unexpected change: ${f}`);
  }
  ac6.infos.push(`${changed.size} changed paths versus ${base}`);
  ac6.infos.push("Shopify updated_at snapshot: separate tool, NOT checked here");

  const used = new Set<Exception>();
  const results = [ac1, ac2, ac3, ac4, ac6, ac7, ...(o.masters ? [master] : []), ...(o.guides ? [guide] : [])].map((c) => c.result(o.exceptions, used));
  for (const x of o.exceptions ?? []) {
    if (used.has(x)) continue;
    const r = results.find((y) => y.id === x.check) ?? results[results.length - 1];
    r.evidence.unshift(`FAIL unused exception (${x.check}, ${x.handle}): ${clip(x.match, 80)}`);
    r.status = "FAIL";
  }
  return { results, rows, baseSha };
}


// Never overwrite a checked file or put a batch report under docs/blog.
export function validateOut(outRel: string, handles: string[]): string | null {
  if (outRel.startsWith("docs/blog/")) return `--out ${outRel} is under docs/blog`;
  const checked = handles.flatMap((h) => ["blog", "guideline"].map((d) => `docs/${d}/${h}.md`));
  return checked.includes(outRel) ? `--out ${outRel} is a checked file` : null;
}

// Keep raw third-party text out of the committed report.
export function renderReport(batch: string, base: string, baseSha: string, results: Result[], rows: Row[], checkIds: boolean): string {
  const L: string[] = [`# Knowledge batch report: ${batch}`, "", `Base: ${base} (${baseSha})`, `Handles: ${rows.length}`, "",
    "Counts and hashes only. Raw text never enters this repo.", "", "## Checks", "", "| Check | Status | FAIL | WARN |", "|---|---|---|---|"];
  for (const r of results) {
    const n = (p: string) => r.evidence.filter((e) => e.startsWith(p)).length;
    L.push(`| ${r.id} ${r.title} | ${r.status} | ${n("FAIL ")} | ${n("WARN ")} |`);
  }
  const cap = 100;
  L.push("", "## Handles", "",
    "| handle | type | raw (relative) | raw sha256 | body sha256 | new tokens | quoted | sentences removed | hedge | products | diff report + addenda (sha256) |",
    "|---|---|---|---|---|---|---|---|---|---|---|");
  for (const r of rows.slice(0, cap)) {
    L.push(`| ${r.handle} | ${r.type} | ${r.rawRel} | ${r.rawSha} | ${r.bodySha.slice(0, 16)} | ${r.tokensNew} | ${r.quoted} | ${r.deleted} | ${r.hedgeBefore}>${r.hedgeAfter} | ${r.productsBefore}>${r.productsAfter} | ${(r.reportFiles ?? []).map((f) => `${f.name} ${f.sha256}`).join(" + ") || "-"} |`);
  }
  if (rows.length > cap) L.push("", `${rows.length - cap} more handles omitted to stay under the line cap.`);
  // A void's reason is free text. Commit only a short hash of it.
  const voids = results.flatMap((r) => r.evidence).flatMap((e) => {
    const m = /^(\S+): VOID (\w+) (\d+) (\[[\w-]+\]): ([\s\S]*)$/.exec(e);
    return m ? [`- ${m[1]}: VOID ${m[2]} ${m[3]} ${m[4]} (reason sha256 ${sha256(m[5]).slice(0, 12)})`] : [];
  });
  if (voids.length) L.push("", "## Voided entries", "", ...voids);
  const sets = results.flatMap((r) => r.evidence).filter((e) => /^\S+: proposed_summary_correction set by addendum-\d+$/.test(e));
  if (sets.length) L.push("", "## Summary corrections from addenda", "", ...sets.map((e) => `- ${e}`));
  const ex = results.flatMap((r) => r.excepted ?? []);
  if (ex.length) {
    L.push("", "## Accepted exceptions", "", "| check | handle | by | date | reason | match sha256 |", "|---|---|---|---|---|---|");
    for (const x of ex) L.push(`| ${x.check} | ${x.handle} | ${x.by} | ${x.date} | ${x.reason.replace(/\|/g, "/")} | ${sha256(x.match).slice(0, 16)} |`);
  }
  L.push("", "Body hashes are the first 16 hex characters of sha256; raw hashes are in full.", "", "## Not covered by this script", "",
    "- AC5 answer checks (harness)",
    "- AC6 Shopify updated_at snapshot (separate tool)",
    checkIds ? "- DOI/PMID resolution: checked with --check-ids (see the run output for the cap)" : "- DOI/PMID resolution: NOT checked (run with --check-ids)",
    "- section placement of edits (R8)",
    "- primary-study abstract presence (only the WARN \"unverified primary\" lines)",
    "", "AC8 sign-off (Brad): PENDING");
  return `${L.join("\n")}\n`;
}


function readFlags(argv: string[]) {
  const text = { type: "string" } as const, on = { type: "boolean" } as const;
  return parseArgs({ args: argv, options: {
    batch: text, handles: text, base: text, reports: text, out: text, exceptions: text, "check-ids-cap": text, example: text,
    "check-ids": on, masters: on, "key-safety-points": on, guides: on, "print-schema": on,
  } }).values;
}

function realPath(p: string): string {
  const rest: string[] = [];
  let cur = p;
  while (!existsSync(cur) && dirname(cur) !== cur) { rest.unshift(basename(cur)); cur = dirname(cur); }
  return join(realpathSync(cur), ...rest);
}

export function main(argv: string[], overrides: Partial<Options> = {}): number {
  const usage = (msg: string) => { console.error(`${msg}\nusage: knowledge-batch-check.ts --batch <name> --handles <file> --base <git ref> [--reports <dir>] [--out <file>] [--exceptions <file>] [--check-ids [--check-ids-cap <n>]] [--masters] [--key-safety-points] [--guides]`); return 2; };
  let a: ReturnType<typeof readFlags>;
  try { a = readFlags(argv); } catch (e) { return usage((e as Error).message); }
  if (a["print-schema"]) { console.log(JSON.stringify(REPORT_SCHEMA, null, 2)); return 0; }
  if (typeof a.example === "string") { console.log(JSON.stringify(exampleReport(a.example), null, 2)); return 0; }
  if (typeof a.batch !== "string" || typeof a.handles !== "string") return usage("--batch and --handles are required");
  if (typeof a.base !== "string") return usage("--base is required (no default)");
  if (a["key-safety-points"] !== undefined && a.masters === undefined) return usage("--key-safety-points needs --masters");
  if (a.masters !== undefined && a.guides !== undefined) return usage("--masters and --guides are separate batches");
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  const handles = readFileSync(a.handles, "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const reportsDir = typeof a.reports === "string" ? resolve(a.reports) : join(homedir(), ".codex-review", "diff-reports", a.batch);
  const out = typeof a.out === "string" ? realPath(resolve(a.out)) : undefined;
  const rel = out ? relative(root, out) : "";
  const outRel = out && !rel.startsWith("..") && !isAbsolute(rel) ? rel : undefined;
  if (outRel) { const bad = validateOut(outRel, handles); if (bad) return usage(bad); }
  if (a.masters !== undefined || a.guides !== undefined) {
    const exRel = `docs/knowledge-refresh/exceptions-${a.batch}.json`;
    if (typeof a.exceptions !== "string" || !existsSync(a.exceptions) || realPath(resolve(a.exceptions)) !== realPath(join(root, exRel))) return usage(`--${a.masters !== undefined ? "masters" : "guides"} needs --exceptions ${exRel}`);
    if (git(root, ["status", "--porcelain", "--", exRel]).trim()) return usage(`${exRel} has uncommitted changes; commit it before the run`);
  }
  let exceptions: Exception[] = [];
  if (a.exceptions !== undefined) {
    if (typeof a.exceptions !== "string" || !existsSync(a.exceptions)) return usage(`--exceptions file not found: ${String(a.exceptions)}`);
    let parsed: unknown;
    try { parsed = JSON.parse(readFileSync(a.exceptions, "utf8")); } catch (e) { return usage(`--exceptions is not JSON: ${(e as Error).message}`); }
    const errs = validateExceptions(parsed);
    if (errs.length) return usage(`--exceptions invalid: ${errs.join("; ")}`);
    exceptions = parsed as Exception[];
  }
  const checkIds = a["check-ids"] === true, capArg = a["check-ids-cap"];
  if (capArg !== undefined && (typeof capArg !== "string" || !/^[1-9]\d*$/.test(capArg))) return usage("--check-ids-cap needs a positive integer");
  const { results, rows, baseSha } = runBatch({ root, batch: a.batch, handles, reportsDir, base: a.base, outRel, exceptions,
    checkIds, masters: a.masters !== undefined, keySafetyPoints: a["key-safety-points"] !== undefined, guides: a.guides !== undefined,
    idCap: typeof capArg === "string" ? Number(capArg) : undefined, ...overrides });
  for (const r of results) {
    console.log(`${r.status} ${r.id} ${r.title}`);
    for (const e of r.evidence) console.log(`    ${e}`);
  }
  if (out) { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, renderReport(a.batch, a.base, baseSha, results, rows, checkIds)); }
  return results.some((r) => r.status === "FAIL") ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.stdout.on("error", (e: NodeJS.ErrnoException) => { if (e.code !== "EPIPE") throw e; }); // the reader closed the pipe early
  process.exitCode = main(process.argv.slice(2)); // process.exit drops text that still waits for a pipe
}
