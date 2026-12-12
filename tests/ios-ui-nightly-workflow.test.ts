// US-64 AC50: the nightly iOS UI run. Pins its triggers, runner, per-job permissions and settings, and runs
// the real report step under a fake `gh`: a failed night comments on the open issue, or opens one for Brad.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string>; if?: string };
type Job = { "runs-on": string; needs?: string; if?: string; permissions?: Record<string, string>; "timeout-minutes": number; steps: Step[] };
const text = readFileSync(join(__dirname, "..", ".github", "workflows", "ios-ui-nightly.yml"), "utf8");
const wf = yaml.load(text) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, Job> };
const ui = wf.jobs["ui-tests"];
const report = wf.jobs.report;
const TITLE = "iOS UI tests nightly failed";

function runReport(openIssues: { number: number; title: string }[], failed = "OnboardingUITests.testA") {
  const dir = mkdtempSync(join(tmpdir(), "ios-ui-report-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  writeFileSync(log, "");
  // `gh issue list ... --jq <expr>` applies the step's own jq expression to the open issues given.
  writeFileSync(join(bin, "gh"), `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$LOG"
if [ "$1 $2" = "issue list" ]; then
  while [ $# -gt 0 ]; do [ "$1" = --jq ] && { jq -r "$2" <<<"$ISSUES"; exit; }; shift; done
fi
exit 0
`);
  chmodSync(join(bin, "gh"), 0o755);
  const step = report.steps[0];
  writeFileSync(join(dir, "step.sh"), step.run!);
  const r = spawnSync("bash", [join(dir, "step.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, ISSUES: JSON.stringify(openIssues), RESULT: "failure", FAILED: failed,
      GH_TOKEN: "x", GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "5", GITHUB_SHA: "a".repeat(40) },
    encoding: "utf8",
  });
  const all = readFileSync(log, "utf8");
  return { code: r.status, all, calls: all.trim().split("\n"), out: r.stdout + r.stderr };
}

describe("nightly iOS UI tests (US-64 AC50)", () => {
  it("runs on a schedule and by hand, never on a push or pull request", () => {
    expect(Object.keys(wf.on).sort()).toEqual(["schedule", "workflow_dispatch"]);
    expect(text).not.toMatch(/pull_request|push:/);
  });
  it("reads contents only, holds no secret, and only the report job may write issues", () => {
    expect(wf.permissions).toEqual({ contents: "read" });
    expect(ui.permissions).toBeUndefined();
    expect(report.permissions).toEqual({ issues: "write" });
    expect(text).not.toContain("secrets.");
    expect(ui.steps[0]).toMatchObject({ with: { "persist-credentials": false } });
  });
  it("runs the repo's UI test script unmodified on the hosted Xcode runner, with the runner-only settings", () => {
    expect(ui["runs-on"]).toBe("xcode-27");
    const run = ui.steps.find((s) => s.run?.includes("ios/scripts/ui-test.sh"))!;
    expect(run.env).toEqual({ HR_SIM_IGNORE_LOAD: "1", HR_SIM_ALLOW_SECOND: "1", HR_SIM_IDLE_MIN: "0", HR_SIM_RUN_LIMIT_SECONDS: "4800" });
    expect(run.run).toContain("set -o pipefail");
    expect(Number(run.env!.HR_SIM_RUN_LIMIT_SECONDS) / 60).toBeLessThan(ui["timeout-minutes"]);
  });
  it("no job is named test or ios-compile, so no merge gate waits on it", () => {
    expect(Object.keys(wf.jobs).sort()).toEqual(["report", "ui-tests"]);
  });
  it("the report runs whenever the UI job did not succeed", () => {
    expect(report.needs).toBe("ui-tests");
    expect(report.if).toBe("always() && needs.ui-tests.result != 'success'");
  });
  it("a failed night with no open issue opens one assigned to Brad, naming the failed tests", () => {
    const r = runReport([{ number: 3, title: "something else" }]);
    expect(r.code).toBe(0);
    expect(r.calls.find((c) => c.startsWith("issue create"))).toContain(`--title ${TITLE} --assignee DrBradStanfield`);
    const create = r.all.slice(r.all.indexOf("issue create"));
    expect(create).toContain("OnboardingUITests.testA");
    expect(create).toContain("https://x/o/r/actions/runs/5");
    expect(r.calls.some((c) => c.startsWith("issue comment"))).toBe(false);
  });
  it("a failed night with the issue still open comments on it instead", () => {
    const r = runReport([{ number: 3, title: "other" }, { number: 8, title: TITLE }]);
    expect(r.code).toBe(0);
    expect(r.calls.find((c) => c.startsWith("issue comment"))).toMatch(/^issue comment 8 -R o\/r --body /);
    expect(r.calls.some((c) => c.startsWith("issue create"))).toBe(false);
  });
});
