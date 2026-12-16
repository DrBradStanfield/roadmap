// US-64 AC45: Deploy skips its own full suite only when ci.yml's push run on
// main passed the exact commit it ships, every suite job green. Any other case
// leaves the proof empty and the suite runs, as it did before. Runs the real
// ci-proof step and the deploy job's decision step under a fake `gh` (real jq),
// `sleep` stubbed.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const text = readFileSync(join(__dirname, "..", ".github", "workflows", "deploy.yml"), "utf8");
type Step = { name?: string; id?: string; if?: string; run?: string; env?: Record<string, string> };
type Job = { "timeout-minutes"?: number; needs?: string | string[]; permissions?: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
const wf = yaml.load(text) as {
  on: { workflow_dispatch: { inputs: Record<string, { type: string; default: unknown }> } };
  jobs: Record<string, Job>;
};
const proofStep = wf.jobs["ci-proof"].steps.find((s) => s.id === "prove")!;
const decideStep = wf.jobs.deploy.steps.find((s) => s.id === "suite")!;

const SHA = "a".repeat(40);
const REPO = "o/r";
const SUITE_JOBS = ["checks", "test",
  ...[1, 2, 3, 4, 5, 6].flatMap((s) => ["UTC", "America/Los_Angeles"].map((tz) => `unit (${s}, ${tz})`))];
const green = (names = SUITE_JOBS) => [...names.map((name) => ({ name, status: "completed", conclusion: "success" })),
  { name: "flake-watch", status: "completed", conclusion: "skipped" }];

type Run = { id: number | string; head_sha?: string; event?: string; head_branch?: string; path?: string; repo?: string;
  conclusion: string | null; completesOn?: number; appearsOn?: number };

// Each list call counts; a run lists from its appearsOn-th call and reads completed from its completesOn-th.
const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$LOG"
[ "$1" = api ] || exit 9
case "$2" in */jobs\\?*) kind=jobs;; *) kind=list;; esac
[ "$FAIL" = "$kind" ] && { echo "HTTP 502" >&2; exit 1; }
[ "$BAD" = "$kind" ] && { echo "<html>not json</html>"; exit 0; }
case "$2" in
  */actions/workflows/ci.yml/runs\\?*) n=$(( $(cat "$LOG.n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$LOG.n"
    jq -c --argjson n "$n" '{workflow_runs: [.runs[] | select((.appearsOn // 1) <= $n)
      | {id, head_sha, event, head_branch, path, head_repository: {full_name: .repo},
         status: (if (.completesOn // 1) <= $n then "completed" else "in_progress" end),
         conclusion: (if (.completesOn // 1) <= $n then .conclusion else null end)}]}' "$SCEN";;
  */actions/runs/*/jobs\\?filter=latest*) jq -c '{total_count: (.jobs | length), jobs}' "$SCEN";;
  *) echo "unexpected: $2" >&2; exit 9;;
esac
`;

// coreutils `timeout`: logs its limit; a call the scenario hangs ends as a real timeout does (exit 124,
// the command never answering); any other call runs.
const FAKE_TIMEOUT = `#!/usr/bin/env bash
echo "timeout $1" >> "$LOG.timeouts"
case "$HANG:$*" in list:*/runs\\?*|jobs:*/jobs\\?*) exit 124;; esac
shift; exec "$@"
`;

function prove(opts: { runs?: Run[]; jobs?: object[]; fail?: "list" | "jobs"; bad?: "list" | "jobs"; hang?: "list" | "jobs"; runTests?: string; sha?: string }) {
  const dir = mkdtempSync(join(tmpdir(), "ci-proof-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  const out = join(dir, "out");
  writeFileSync(join(bin, "gh"), FAKE_GH);
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\necho \"$1\" >> \"$LOG.sleeps\"\n");
  writeFileSync(join(bin, "timeout"), FAKE_TIMEOUT);
  for (const f of ["gh", "sleep", "timeout"]) chmodSync(join(bin, f), 0o755);
  writeFileSync(log, "");
  writeFileSync(out, "");
  const runs = (opts.runs ?? []).map((r) => ({ head_sha: SHA, event: "push", head_branch: "main",
    path: ".github/workflows/ci.yml", repo: REPO, ...r }));
  writeFileSync(join(dir, "scen.json"), JSON.stringify({ runs, jobs: opts.jobs ?? green() }));
  writeFileSync(join(dir, "step.sh"), proofStep.run!);
  const r = spawnSync("bash", [join(dir, "step.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: "x", GITHUB_REPOSITORY: REPO, GITHUB_SHA: opts.sha ?? SHA,
      GITHUB_OUTPUT: out, LOG: log, SCEN: join(dir, "scen.json"), RUN_TESTS: opts.runTests ?? "false",
      FAIL: opts.fail ?? "", BAD: opts.bad ?? "", HANG: opts.hang ?? "" },
    encoding: "utf8",
  });
  const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
  const sleeps = existsSync(`${log}.sleeps`) ? readFileSync(`${log}.sleeps`, "utf8").split("\n").filter(Boolean) : [];
  const timeouts = existsSync(`${log}.timeouts`) ? readFileSync(`${log}.timeouts`, "utf8").split("\n").filter(Boolean) : [];
  return { code: r.status, out: r.stdout + r.stderr, output: readFileSync(out, "utf8"), calls, sleeps, timeouts };
}

const PROVEN = `proven_sha=${SHA}\n`;

describe("deploy.yml ci-proof (US-64 AC45)", { timeout: 60_000 }, () => {
  it("a green push run with every suite job green proves the commit, with one list and one jobs read", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }] });
    expect(r.code).toBe(0);
    expect(r.output).toBe(PROVEN);
    expect(r.calls).toEqual([
      `api repos/${REPO}/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&branch=main&per_page=100`,
      `api repos/${REPO}/actions/runs/7/jobs?filter=latest&per_page=100`,
    ]);
  });

  it("run_tests forces the suite: nothing is read and nothing is proven", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], runTests: "true" });
    expect([r.code, r.output, r.calls]).toEqual([0, "", []]);
    expect(r.out).toContain("run_tests was set");
  });

  it("an empty run_tests (input missing) proves nothing", () => {
    expect(prove({ runs: [{ id: 7, conclusion: "success" }], runTests: "" }).output).toBe("");
  });

  it("no push run for the commit (auto-ship's GITHUB_TOKEN merge) proves nothing after 6 looks", () => {
    const r = prove({ runs: [] });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.calls.filter((c) => c.includes("/runs?"))).toHaveLength(6);
    expect(r.out).toContain("no CI push run on main");
  });

  it.each([
    ["a pull_request run on the same sha", { event: "pull_request" }],
    ["a manual (workflow_dispatch) run on the same sha", { event: "workflow_dispatch" }],
    ["a nightly (schedule) run on the same sha", { event: "schedule" }],
    ["a forked repository's run on the same sha", { repo: "fork/r" }],
    ["a run on another branch", { head_branch: "feature" }],
    ["a run for another commit", { head_sha: "b".repeat(40) }],
    ["another workflow's run", { path: ".github/workflows/ci-shuffle.yml" }],
  ])("%s proves nothing", (_, over) => {
    const r = prove({ runs: [{ id: 7, conclusion: "success", ...over }] });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.calls.some((c) => c.includes("/jobs"))).toBe(false);
  });

  it("a run still in progress (or being re-run) is waited for, then proves the commit when it ends green", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success", completesOn: 4 }] });
    expect(r.output).toBe(PROVEN);
    expect(r.sleeps).toEqual(["10", "10", "10"]);
  });

  it("a run that never finishes proves nothing after 120 looks", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success", completesOn: 999 }] });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.calls).toHaveLength(120);
    expect(r.out).toContain("did not finish within 20 minutes");
  });

  it.each(["failure", "cancelled", "timed_out", "startup_failure"])("a run that ended %s proves nothing", (c) => {
    const r = prove({ runs: [{ id: 7, conclusion: c }] });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.out).toContain(`ended '${c}'`);
  });

  it("the newest push run decides: a red re-push after an older green one proves nothing", () => {
    expect(prove({ runs: [{ id: 7, conclusion: "success" }, { id: 9, conclusion: "failure" }] }).output).toBe("");
    expect(prove({ runs: [{ id: 9, conclusion: "success" }, { id: 7, conclusion: "failure" }] }).output).toBe(PROVEN);
  });

  it("a green run whose Los Angeles shard was skipped (a path filter) proves nothing, and names the shard", () => {
    const jobs = green().map((j) => (j.name === "unit (3, America/Los_Angeles)" ? { ...j, conclusion: "skipped" } : j));
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], jobs });
    expect(r.output).toBe("");
    expect(r.out).toContain("unit (3, America/Los_Angeles)");
  });

  it("a green run with UTC shards only (a pull request's matrix) proves nothing", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], jobs: green(SUITE_JOBS.filter((n) => !n.includes("Los_Angeles"))) });
    expect(r.output).toBe("");
  });

  it.each(["checks", "test"])("a green run whose %s job did not succeed proves nothing", (name) => {
    const jobs = green().map((j) => (j.name === name ? { ...j, conclusion: "cancelled" } : j));
    expect(prove({ runs: [{ id: 7, conclusion: "success" }], jobs }).output).toBe("");
  });

  it("a job still running in the latest attempt proves nothing", () => {
    const jobs = green().map((j) => (j.name === "test" ? { ...j, status: "in_progress", conclusion: null } : j));
    expect(prove({ runs: [{ id: 7, conclusion: "success" }], jobs }).output).toBe("");
  });

  it.each(["list", "jobs"] as const)("an API error on the %s call proves nothing and does not fail the job", (fail) => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], fail });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.out).toContain("could not be read");
  });

  it.each(["list", "jobs"] as const)("malformed JSON on the %s call proves nothing and does not fail the job", (bad) => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], bad });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.out).toContain("could not be parsed");
  });

  it("a lookalike job name does not stand in for a required job", () => {
    const jobs = green().map((j) => (j.name === "checks" ? { ...j, name: "checks (lite)" } : j));
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], jobs });
    expect(r.output).toBe("");
    expect(r.out).toContain("missing or not green: checks");
  });

  it("a run id that is not a number proves nothing and is never put in a URL", () => {
    const r = prove({ runs: [{ id: "7/../../x", conclusion: "success" }] });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.out).toContain("is not a number");
    expect(r.calls.some((c) => c.includes("/jobs"))).toBe(false);
  });

  it.each(["list", "jobs"] as const)("a %s call that never answers times out at 30 s and proves nothing", (hang) => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }], hang });
    expect([r.code, r.output]).toEqual([0, ""]);
    expect(r.out).toContain("no answer in 30 s");
    expect(r.calls.some((c) => c.includes(hang === "list" ? "/runs?" : "/jobs?"))).toBe(false);
  });

  it("every gh call in the step runs under a 30 s timeout", () => {
    const r = prove({ runs: [{ id: 7, conclusion: "success" }] });
    expect(r.output).toBe(PROVEN);
    expect(r.timeouts).toEqual(["timeout 30", "timeout 30"]);
    expect(proofStep.run!.match(/\bgh api\b/g)).toHaveLength(proofStep.run!.match(/\btimeout 30 gh api\b/g)!.length);
  });

  it("the job's limit leaves room past the 20-minute wait", () => {
    expect(wf.jobs["ci-proof"]["timeout-minutes"]).toBeGreaterThan(20);
  });

  it("a sha that is not 40 hex proves nothing and reads nothing", () => {
    const r = prove({ sha: "main" });
    expect([r.code, r.output, r.calls]).toEqual([0, "", []]);
  });
});

function decide(proven: string, head: string) {
  const dir = mkdtempSync(join(tmpdir(), "ci-decide-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\n[ "$*" = "rev-parse HEAD" ] && { echo ${head}; exit 0; }\nexit 9\n`);
  chmodSync(join(bin, "git"), 0o755);
  const out = join(dir, "out");
  writeFileSync(out, "");
  writeFileSync(join(dir, "step.sh"), decideStep.run!);
  const r = spawnSync("bash", [join(dir, "step.sh")], { env: { PATH: `${bin}:${process.env.PATH}`, PROVEN_SHA: proven, GITHUB_OUTPUT: out } });
  expect(r.status).toBe(0);
  return readFileSync(out, "utf8");
}

describe("deploy job: the suite is skipped only for the proven commit (US-64 AC45)", () => {
  it("skips when the checked-out main tip is the proven commit", () => {
    expect(decide(SHA, SHA)).toBe("skip=true\n");
  });
  it("runs when main moved on after the dispatch (or an old Deploy is re-run)", () => {
    expect(decide(SHA, "c".repeat(40))).toBe("");
  });
  it("runs when nothing was proven", () => {
    expect(decide("", SHA)).toBe("");
  });

  it("the suite step runs unless skip is exactly 'true'", () => {
    const suite = wf.jobs.deploy.steps.find((s) => s.run === "npm run test:all")!;
    expect(suite.if).toBe("steps.suite.outputs.skip != 'true'");
    expect(wf.jobs.deploy.steps.indexOf(decideStep)).toBeLessThan(wf.jobs.deploy.steps.indexOf(suite));
    expect(decideStep.env).toEqual({ PROVEN_SHA: "${{ needs.ci-proof.outputs.proven_sha }}" });
  });
  // US-64 AC49: the deploy's typecheck repeats CI's `checks` job on the same commit, which the
  // proof requires green, so it is skipped exactly when the suite is; the builds the deploy ships still run.
  it("the typecheck step is skipped on the suite's condition only, and the widget builds always run", () => {
    const steps = wf.jobs.deploy.steps;
    const typecheck = steps.find((s) => s.run === "npm run typecheck:all")!;
    expect(typecheck.if).toBe("steps.suite.outputs.skip != 'true'");
    expect(steps.indexOf(decideStep)).toBeLessThan(steps.indexOf(typecheck));
    expect(proofStep.run).toContain('["checks", "test",');
    const builds = steps.find((s) => s.run?.includes("npm run build:shopify-prod"))!;
    expect(builds.if).toBeUndefined();
    expect(builds.run).toContain("npm run build:widget");
    const suite = steps.find((s) => s.run === "npm run test:all")!;
    expect(steps.indexOf(builds)).toBeLessThan(steps.indexOf(suite));
    expect(suite.env?.REQUIRE_STOREFRONT).toBe("true");
  });
  it("deploy waits on ci-proof, which reads actions only and holds no secret", () => {
    expect(wf.jobs.deploy.needs).toEqual(expect.arrayContaining(["gate", "pages-smoke", "ci-proof"]));
    expect(wf.jobs["ci-proof"].needs).toBe("gate");
    expect(wf.jobs["ci-proof"].permissions).toEqual({ actions: "read" });
    expect(JSON.stringify(wf.jobs["ci-proof"])).not.toContain("secrets.");
    expect(proofStep.env?.RUN_TESTS).toBe("${{ inputs.run_tests }}");
  });
  it("run_tests is a boolean input that defaults to false", () => {
    expect(wf.on.workflow_dispatch.inputs.run_tests).toMatchObject({ type: "boolean", default: false });
  });
});
