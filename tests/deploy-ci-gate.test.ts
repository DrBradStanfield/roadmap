// US-64 AC51: Deploy refuses a commit whose CI is not green, unless override_ci states a reason, which the run
// logs and the Deploying issue shows. Runs the real steps from deploy.yml under a fake `gh` (real jq), `sleep` stubbed.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Step = { id?: string; name?: string; if?: string; run?: string; uses?: string; with?: Record<string, unknown>; env?: Record<string, string> };
const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "deploy.yml"), "utf8")) as {
  on: { workflow_dispatch: { inputs: Record<string, object> } };
  jobs: Record<string, { needs?: string | string[]; if?: string; "continue-on-error"?: boolean; permissions?: object; outputs?: object; steps: Step[] }>;
};
const gate = wf.jobs["ci-green"];
const SHA = "a".repeat(40);
const LIST = `repos/o/r/actions/workflows/ci.yml/runs?head_sha=${SHA}&branch=main&per_page=100`;
const REQUIRED = ["checks", "test", ...[1, 2, 3, 4, 5, 6].flatMap((s) => ["UTC", "America/Los_Angeles"].map((z) => `unit (${s}, ${z})`))];
const job = (name: string, conclusion: string | null = "success") => ({ name, status: conclusion ? "completed" : "in_progress", conclusion });
const GREEN = [...REQUIRED.map((n) => job(n)), job("flake-watch", "skipped")];

// A run reads as finished from its `doneOn`-th list call. FAIL: list or jobs calls that fail, or answer junk.
const FAKE_GH = `#!/usr/bin/env bash
echo "$2" >> "$D/log"
case "$2" in */jobs\\?*) kind=jobs;; *) kind=list;; esac
n=$(grep -c "$([ $kind = jobs ] && echo '/jobs?' || echo '/runs?head')" "$D/log")
[ "$FAIL" = "$kind" ] && [ "$n" -le "$FAILS" ] && { echo "$JUNK"; exit "$FAILRC"; }
[ $kind = jobs ] && { jq '{jobs}' "$D/scen"; exit; }
jq --argjson n "$n" '{workflow_runs: [.runs[] | if (.doneOn // 1) <= $n then .status = "completed" else .status = "in_progress" | .conclusion = null end]}' "$D/scen"
`;

function ciGreen(runs: object[], opts: { jobs?: object[]; override?: string; env?: Record<string, string> } = {}) {
  const D = mkdtempSync(join(tmpdir(), "ci-green-"));
  const files = { gh: FAKE_GH, sleep: `#!/bin/sh\necho "$1" >> "$D/sleeps"\n`, timeout: `#!/bin/sh\nshift; exec "$@"\n` };
  for (const [f, text] of Object.entries(files)) { writeFileSync(join(D, f), text); chmodSync(join(D, f), 0o755); }
  const full = runs.map((r) => ({ id: 7, event: "push", conclusion: "success", head_sha: SHA, head_branch: "main",
    path: ".github/workflows/ci.yml", head_repository: { full_name: "o/r" }, ...r }));
  writeFileSync(join(D, "scen"), JSON.stringify({ runs: full, jobs: opts.jobs ?? GREEN }));
  for (const f of ["log", "sleeps", "summary", "output"]) writeFileSync(join(D, f), "");
  writeFileSync(join(D, "step.sh"), gate.steps[0].run!);
  const r = spawnSync("bash", ["-e", join(D, "step.sh")], { encoding: "utf8", env: { PATH: `${D}:${process.env.PATH}`, D, GITHUB_REPOSITORY: "o/r", GITHUB_SHA: SHA,
    GITHUB_TRIGGERING_ACTOR: "brad", GITHUB_STEP_SUMMARY: join(D, "summary"), GITHUB_OUTPUT: join(D, "output"), OVERRIDE: opts.override ?? "", FAIL: "", FAILS: "99", FAILRC: "1", JUNK: "", ...opts.env } });
  const read = (f: string) => readFileSync(join(D, f), "utf8");
  return { code: r.status, out: r.stdout + r.stderr, calls: read("log").split("\n").filter(Boolean), waits: read("sleeps").split("\n").filter(Boolean), summary: read("summary"), output: read("output") };
}

describe("deploy.yml ci-green (US-64 AC51)", { timeout: 60_000 }, () => {
  it("allows a commit whose push CI run is green, flake-watch skipped", () => {
    const r = ciGreen([{}]);
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toEqual([LIST, "repos/o/r/actions/runs/7/jobs?filter=latest&per_page=100"]);
    expect([r.summary, r.output]).toEqual(["", ""]);
  });

  it.each(["failure", "cancelled", "timed_out", "startup_failure", "skipped"])("refuses when CI ended %s", (conclusion) => {
    const r = ciGreen([{ conclusion }]);
    expect(r.code).toBe(1);
    expect(r.out).toContain(`::error title=Deploy refused::CI's push run 7 for ${SHA} ended '${conclusion}'`);
  });

  it.each(REQUIRED)("refuses when %s is skipped, missing or unfinished in a run that reads green", (name) => {
    const rest = GREEN.filter((j) => j.name !== name);
    for (const jobs of [rest, [...rest, job(name, "skipped")], [...rest, job(name, null)], [...rest, job(`${name} (lite)`)]]) {
      const r = ciGreen([{}], { jobs });
      expect([r.code, r.out]).toEqual([1, expect.stringContaining(`missing or not green: ${name}.`)]);
    }
  });

  it("waits for a run in progress, then goes by its result", () => {
    expect(ciGreen([{ doneOn: 4 }])).toMatchObject({ code: 0, waits: ["10", "10", "10"] });
    expect(ciGreen([{ doneOn: 3, conclusion: "failure" }]).code).toBe(1);
  });

  it("refuses a run still unfinished after 120 looks", () => {
    const r = ciGreen([{ doneOn: 999 }]);
    expect([r.code, r.calls.length]).toEqual([1, 120]);
    expect(r.out).toContain("has not finished");
  });

  it("refuses after 6 looks when CI has no run on the commit", () => {
    const r = ciGreen([]);
    expect([r.code, r.calls.length]).toEqual([1, 6]);
    expect(r.out).toContain("no push or manual run on main");
  });

  it.each([
    ["pull request", { event: "pull_request" }], ["nightly", { event: "schedule" }], ["fork", { head_repository: { full_name: "x/r" } }],
    ["other branch's", { head_branch: "x" }], ["other commit's", { head_sha: "b".repeat(40) }], ["other workflow's", { path: ".github/workflows/ci-shuffle.yml" }],
  ])("a %s run does not stand in for CI on the commit", (_, over) => {
    expect(ciGreen([over]).code).toBe(1);
  });

  it("the newest push run decides, and a manual run counts only when there is no push run (auto-ship)", () => {
    const manual = { id: 9, event: "workflow_dispatch" };
    expect(ciGreen([{ id: 7 }, { id: 8, conclusion: "failure" }]).code).toBe(1);
    expect(ciGreen([{ id: 8 }, { id: 7, conclusion: "failure" }]).code).toBe(0);
    expect(ciGreen([{ conclusion: "failure" }, manual]).code).toBe(1);
    expect(ciGreen([manual]).code).toBe(0);
    expect(ciGreen([{ ...manual, id: 7, conclusion: "failure" }, manual]).code).toBe(0); // two manual runs: the newest
    expect(ciGreen([{ ...manual, conclusion: "failure" }]).code).toBe(1);
  });

  it.each(["schedule", "workflow_dispatch"])("a red %s run on the commit refuses a green push run; the newest finished one that was not cancelled decides", (event) => {
    const later = { id: 9, event };
    for (const conclusion of ["failure", "timed_out", "startup_failure"]) {
      const r = ciGreen([{}, { ...later, conclusion }]);
      expect([r.code, r.out]).toEqual([1, expect.stringContaining(`CI's newest nightly or manual run on ${SHA} is not green: ${event} run 9 ended ${conclusion}.`)]);
    }
    const red = { ...later, conclusion: "failure" };
    expect(ciGreen([{}, later]).code).toBe(0);
    expect(ciGreen([{}, red, { ...later, id: 10 }]).code).toBe(0); // a newer green one clears it
    expect(ciGreen([{}, { ...later, id: 8 }, red]).code).toBe(1);
    expect(ciGreen([{}, red, { ...later, id: 10, conclusion: "cancelled" }]).code).toBe(1); // a cancel cannot hide it
    expect(ciGreen([{}, red, { ...later, id: 10, doneOn: 999 }]).code).toBe(1); // nor can one still running
    expect(ciGreen([{}, { ...later, doneOn: 999 }]).code).toBe(0); // a first attempt still running is not red
    expect(ciGreen([{}, { ...later, doneOn: 999, run_attempt: 2 }]).out).toContain(`${event} run 9 is being re-run`);
    expect(ciGreen([{ conclusion: "failure" }, later]).code).toBe(1); // never outranks a red push run
    for (const over of [{ head_sha: "b".repeat(40) }, { head_branch: "x" }, { head_repository: { full_name: "x/r" } }, { path: "x.yml" }])
      expect(ciGreen([{}, { ...red, ...over }]).code).toBe(0);
    expect(ciGreen([{}, red], { override: "why" }).output).toContain(`What the gate found: \`CI's newest nightly or manual run on ${SHA} is not green: ${event} run 9 ended failure\``);
  });

  it("refuses a commit or run id that is not in its usual form", () => {
    expect(ciGreen([{}], { env: { GITHUB_SHA: "main" } }).out).toContain("'main' is not a full commit sha");
    expect(ciGreen([{ id: "7/../8" }]).out).toContain("id '7/../8' is not a number");
  });

  it.each(["list", "jobs"])("refuses when the %s read fails 3 times or answers junk; one failure is retried", (FAIL) => {
    for (const env of [{ FAIL }, { FAIL, FAILRC: "0", JUNK: "<html>" }, { FAIL, FAILRC: "0", JUNK: "{}" }, { FAIL, FAILRC: "0" }] as Record<string, string>[]) {
      const r = ciGreen([{}], { env });
      expect(r.code, JSON.stringify(env)).toBe(1);
      expect(r.out).toMatch(/GitHub could not be read|could not be parsed/);
    }
    expect(ciGreen([{}], { env: { FAIL, FAILS: "2" } }).code).toBe(0);
  });

  it("an override allows each refusal and logs who, why and what CI said, without waiting", () => {
    const override = "  store is\r\n\tdown ";
    for (const [runs, env, found] of [[[{ conclusion: "failure" }], {}, "ended 'failure'"], [[], {}, "no push or manual run"],
      [[{ doneOn: 999 }], {}, "has not finished"], [[{}], { FAIL: "list" }, "GitHub could not be read"]] as [object[], Record<string, string>, string][]) {
      const r = ciGreen(runs, { override, env });
      expect([r.code, r.waits.includes("10")]).toEqual([0, false]);
      const note = r.summary.trimEnd();
      expect(note).toMatch(new RegExp(`^CI gate overridden by \`brad\` for \`${SHA}\`\\. Reason: \`store is down\`\\. What the gate found: \`[^\`\\n]+\`\\.$`));
      expect(note).toContain(found);
      expect(r.out).toContain(`::warning title=CI gate overridden::${note}\n`);
      expect(r.output).toBe(`override_note=${note}\n`);
    }
  });

  it("a reason stays one line of plain text in a code span, 300 characters at most", () => {
    const reasonOf = (override: string) => {
      const r = ciGreen([{ conclusion: "failure" }], { override });
      expect([r.code, r.output.split("\n").length], override).toEqual([0, 2]);
      expect(r.out.split("\n").filter((l) => l.startsWith("::"))).toHaveLength(1);
      expect(r.output.match(/`/g), override).toHaveLength(8); // the note's own four spans, no more
      return r.output.match(/Reason: `(.*?)`\. What/)?.[1];
    };
    expect(reasonOf("a\nproven_sha=x\n::error::y\u2028z\u0007\u202e!")).toBe("a proven_sha=x ::error::y z !");
    expect(reasonOf("`$(touch x)` @someone #1 [a](https://x) ``` <img src=x> \\")).toBe("'$(touch x)' @someone #1 [a](https://x) ''' <img src=x> \\");
    expect(reasonOf("$(exit 3) ${SHA} \"'; exit 4 #")).toBe("$(exit 3) ${SHA} \"'; exit 4 #");
    expect(reasonOf("é😀".repeat(200))).toBe(`${"é😀".repeat(150)}…`);
    expect(reasonOf("x".repeat(300))).toBe("x".repeat(300));
    expect(ciGreen([{ conclusion: "failure" }], { override: "100%0Asure" }).out).toContain("Reason: `100%250Asure`"); // a log command decodes %0A
  });

  it("a refusal says that shipping anyway needs Brad's word, and prints the command", () => {
    const r = ciGreen([{ conclusion: "failure" }]);
    expect(r.out).toContain("Shipping without green CI needs Brad's word for this commit; with it: gh workflow run deploy.yml --ref main -f override_ci=\"Brad's words, and why\" (the reason is public: keep it general). A failed Pages build or a failing suite still stops an override; the way past those is the manual deploy in docs/deploy-runbook.md, also only with Brad's word");
    expect((wf.on.workflow_dispatch.inputs.override_ci as { description: string }).description).toMatch(/Needs Brad's word.*public.*keep it general.*failed Pages build or a failing suite still stops it.*docs\/deploy-runbook\.md/);
    expect([r.summary, r.output]).toEqual(["", ""]);
  });

  it("a blank override is no override, and one on a green commit logs no override", () => {
    expect(ciGreen([{ conclusion: "failure" }], { override: " \n\u200b " }).code).toBe(1);
    expect(ciGreen([{}], { override: "why" })).toMatchObject({ code: 0, summary: "", output: "" });
  });

  it("deploy needs this job, which reads actions only and cannot be skipped past", () => {
    expect(wf.jobs.deploy.needs).toEqual(["gate", "pages-smoke", "ci-proof", "ci-green"]);
    expect(wf.jobs.deploy.if).toBeUndefined();
    expect([gate.if, gate["continue-on-error"], gate.steps[0].if, gate.steps.length]).toEqual([undefined, undefined, undefined, 1]);
    expect(gate.permissions).toEqual({ actions: "read" });
    expect(gate.steps[0].env).toEqual({ GH_TOKEN: "${{ github.token }}", OVERRIDE: "${{ inputs.override_ci }}" });
    expect(wf.on.workflow_dispatch.inputs.override_ci).toMatchObject({ type: "string", default: "" });
  });

  it("asks for the same jobs as ci-proof", () => {
    const list = (s?: string) => s?.match(/\["checks", "test", .*\]/)?.[0];
    expect(list(gate.steps[0].run)).toBeDefined();
    expect(list(gate.steps[0].run)).toBe(list(wf.jobs["ci-proof"].steps[0].run));
  });
});

describe("a refused deploy ends at once (US-64 AC51)", () => {
  const needs = (j: string) => [wf.jobs[j].needs ?? []].flat();
  // GitHub runs a job with no `if` only when every job it needs, near or far, succeeded.
  const starts = (j: string, results: Record<string, string>): boolean =>
    needs(j).every((n) => (results[n] ?? "success") === "success" && starts(n, results));

  it("the Pages smoke and ci-proof wait for ci-green, and ci-green for neither", () => {
    expect([needs("ci-green"), needs("pages-smoke"), needs("ci-proof")]).toEqual([["gate"], ["gate", "ci-green"], ["gate", "ci-green"]]);
  });
  it("no job after the gate has its own `if` or forgives a failure, so each stops when one before it did not succeed", () => {
    const after = Object.keys(wf.jobs).filter((j) => j !== "gate");
    expect(after).toEqual(["pages-smoke", "ci-proof", "ci-green", "deploy", "verify-live"]);
    for (const j of after) expect([j, wf.jobs[j].if, wf.jobs[j]["continue-on-error"]]).toEqual([j, undefined, undefined]);
    const running = (r: Record<string, string>) => after.filter((j) => starts(j, r));
    for (const result of ["failure", "cancelled", "skipped"]) {
      expect(running({ "ci-green": result })).toEqual(["ci-green"]);
      expect(running({ gate: result })).toEqual([]);
      for (const j of ["pages-smoke", "ci-proof"]) expect(running({ [j]: result })).toEqual(["pages-smoke", "ci-proof", "ci-green"]);
    }
    expect(running({})).toEqual(after); // allowed, or overridden: ci-green ends in success and both run
  });
});

describe("an override is put on the Deploying issue (US-64 AC51)", { timeout: 60_000 }, () => {
  const job = wf.jobs["pages-smoke"];
  const step = job.steps[0];
  function comment(NOTE: string, failures: number) {
    const D = mkdtempSync(join(tmpdir(), "override-"));
    const files = { gh: `#!/bin/bash\nprintf '%s\\0' "$@" > "$D/args"; echo x >> "$D/n"; [ "$(wc -l < "$D/n")" -gt ${failures} ]\n`, sleep: "#!/bin/sh\n", timeout: `#!/bin/sh\nshift; exec "$@"\n` };
    for (const [f, text] of Object.entries(files)) { writeFileSync(join(D, f), text); chmodSync(join(D, f), 0o755); }
    writeFileSync(join(D, "summary"), "");
    const r = spawnSync("bash", ["-ec", step.run!], { encoding: "utf8", cwd: D, env: { PATH: `${D}:${process.env.PATH}`, D, NOTE, NOTIFY_ISSUE: "42", GITHUB_REPOSITORY: "o/r",
      GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "77", GITHUB_STEP_SUMMARY: join(D, "summary") } });
    return { code: r.status, out: r.stdout + r.stderr, tries: readFileSync(join(D, "n"), "utf8").length / 2, args: readFileSync(join(D, "args"), "utf8").split("\0").slice(0, -1), summary: readFileSync(join(D, "summary"), "utf8") };
  }
  it("ci-green hands on its note; the first step of the Pages smoke posts it, only when there is one", () => {
    expect([gate.outputs, gate.steps[0].id]).toEqual([{ override_note: "${{ steps.check.outputs.override_note }}" }, "check"]);
    expect(step.if).toBe("needs.ci-green.outputs.override_note != ''");
    expect(step.env).toEqual({ GH_TOKEN: "${{ github.token }}", NOTE: "${{ needs.ci-green.outputs.override_note }}", NOTIFY_ISSUE: "${{ needs.gate.outputs.notify_issue }}" });
    expect(job.permissions).toEqual({ contents: "read", actions: "read", issues: "write" }); // as before AC51
  });
  it("posts the real note to the Deploying issue as text", () => {
    const { output } = ciGreen([{ conclusion: "failure" }], { override: "Brad: ship it $(touch pwned) `id` @someone" });
    const note = output.trimEnd().replace("override_note=", "");
    const r = comment(note, 0);
    expect([r.code, r.tries, r.summary]).toEqual([0, 1, ""]);
    expect(r.args).toEqual(["issue", "comment", "42", "-R", "o/r", "--body", `@DrBradStanfield, ${note} Run: https://x/o/r/actions/runs/77`]);
    expect(note).toContain("Reason: `Brad: ship it $(touch pwned) 'id' @someone`");
  });
  it("tries 3 times, then warns in the log and the summary and lets the deploy go on", () => {
    expect(comment("n", 2)).toMatchObject({ code: 0, tries: 3, summary: "" });
    const r = comment("n", 9);
    expect([r.code, r.tries]).toEqual([0, 3]);
    for (const text of [r.out, r.summary]) expect(text).toContain("The override could not be written on the Deploying issue #42");
  });
});

describe("the deploy job ships the commit that was checked (US-64 AC51)", () => {
  const [checkout, guard] = wf.jobs.deploy.steps;
  it("checks out the dispatched commit", () => {
    expect(checkout.with).toEqual({ ref: "${{ github.sha }}" });
  });
  it("checks the live stores with that commit's own script", () => {
    expect(wf.jobs["verify-live"].steps[0].with).toEqual({ ref: "${{ github.sha }}" });
  });
  it.each([[SHA, 0], ["b".repeat(40), 1], ["", 1]])("a re-run with main at '%s' exits %i", (tip, code) => {
    const D = mkdtempSync(join(tmpdir(), "rerun-"));
    writeFileSync(join(D, "git"), `#!/bin/sh\n[ "$*" = "ls-remote origin refs/heads/main" ] && printf '%s\\trefs/heads/main\\n' "${tip}"\n`);
    chmodSync(join(D, "git"), 0o755);
    expect(guard.if).toBe("github.run_attempt != '1'");
    expect(spawnSync("bash", ["-ec", guard.run!], { env: { PATH: `${D}:${process.env.PATH}`, GITHUB_SHA: SHA } }).status).toBe(code);
  });
});
