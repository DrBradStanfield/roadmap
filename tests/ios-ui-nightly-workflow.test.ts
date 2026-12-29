// US-64 AC50: the nightly iOS UI run. Pins its triggers, runner, per-job permissions and settings, and runs
// the real report step under a fake `gh`: a failed night comments on the open issue, or opens one for Brad.
import { readCode } from "./source-code.mjs";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Step = { name?: string; uses?: string; run?: string; env?: Record<string, string>; if?: string };
type Job = { "runs-on": string; needs?: string[]; if?: string; permissions?: Record<string, string>; "timeout-minutes": number; strategy?: { matrix: { part: number[] } }; steps: Step[] };
const text = readFileSync(join(__dirname, "..", ".github", "workflows", "ios-ui-nightly.yml"), "utf8");
const wf = yaml.load(text) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, Job> };
const ui = wf.jobs["ui-tests"];
const report = wf.jobs.report;
const TITLE = "iOS UI tests nightly failed";
const SEND = "ChatKeyboardUITests/testSendingLowersTheKeyboard_US52_AC6c";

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
    env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, ISSUES: JSON.stringify(openIssues), UI: "failure", UNIT: "success", FAILED: failed,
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
    expect(run.env).toEqual({ HR_SIM_IGNORE_LOAD: "1", HR_SIM_ALLOW_SECOND: "1", HR_SIM_IDLE_MIN: "0", HR_SIM_RUN_LIMIT_SECONDS: "4800",
      UI_TEST_SKIP: SEND, PART: "${{ matrix.part }}" });
    expect(run.run).toContain("set -o pipefail");
    expect(Number(run.env!.HR_SIM_RUN_LIMIT_SECONDS) / 60).toBeLessThan(ui["timeout-minutes"]);
  });
  it("sets the region before the tests, so Apple shows the sheet they answer", () => {
    const at = (words: string) => ui.steps.findIndex((s) => s.run?.includes(words));
    expect(at("defaults write -g AppleLocale en_NZ")).toBeGreaterThan(-1);
    expect(at("defaults write -g AppleLocale en_NZ")).toBeLessThan(at("ios/scripts/ui-test.sh"));
  });
  it.each([
    ["every test ran", "A/testA\nB/testB\n", "passed: A.testA\nFAILED: B.testB\n", "failed1=B.testB "],
    ["the part stopped early", "A/testA\nB/testB\n", "FAILED: A.testA\n", "failed1=A.testA (part 1 stopped early: 1 of 2 tests ran) "],
    ["the part never started", null, null, "failed1=(part 1 stopped early: 0 of 0 tests ran) "],
    ["a test was tried twice", "A/testA\n", "retrying once, the app had no process ID at launch: A.testA\npassed: A.testA\n", "failed1="],
  ])("names what failed when %s", (_name, given, log, expected) => {
    const dir = mkdtempSync(join(tmpdir(), "ios-ui-summary-"));
    if (given) writeFileSync(join(dir, "ui-tests"), given);
    if (log) writeFileSync(join(dir, "ui-test.log"), log);
    const [output, summary] = [join(dir, "output"), join(dir, "summary")];
    const r = spawnSync("bash", ["-e", "-c", ui.steps.find((s) => s.name === "Name the failed tests")!.run!], {
      env: { PATH: process.env.PATH, RUNNER_TEMP: dir, PART: "1", GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary }, encoding: "utf8",
    });
    expect(r.status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(`${expected}\n`);
    expect(readFileSync(summary, "utf8").includes("retrying once")).toBe(!!log?.includes("retrying"));
  });
  it("no job is named test or ios-compile, so no merge gate waits on it", () => {
    expect(Object.keys(wf.jobs).sort()).toEqual(["report", "ui-tests", "unit-tests"]);
  });
  it("the report runs only when a test job failed, not when a run was cancelled", () => {
    expect(report.needs).toEqual(["ui-tests", "unit-tests"]);
    expect(report.if).toBe("always() && (needs.ui-tests.result == 'failure' || needs.unit-tests.result == 'failure')");
  });
  it("looks only at issues the workflow token opened, as the other watch workflows do", () => {
    const r = runReport([]);
    expect(r.calls.find((c) => c.startsWith("issue list"))).toContain("--state open --author app/github-actions ");
  });

  // The chat send test sends a chat turn: a night never runs it (no server on the runner, and never an unattended model call).
  describe("the tests it leaves out", () => {
    function runTests(skip: string, part = 0) {
      const dir = mkdtempSync(join(tmpdir(), "ios-ui-run-"));
      mkdirSync(join(dir, "ios", "scripts"), { recursive: true });
      symlinkSync(join(__dirname, "..", "ios", "HealthRoadmapUITests"), join(dir, "ios", "HealthRoadmapUITests"));
      writeFileSync(join(dir, "ios", "scripts", "ui-test.sh"), '#!/bin/sh\nprintf "%s\\n" "$@" > "$ARGS"\n');
      chmodSync(join(dir, "ios", "scripts", "ui-test.sh"), 0o755);
      const args = join(dir, "args");
      writeFileSync(args, "");
      const r = spawnSync("bash", ["-e", "-c", ui.steps.find((s) => s.env?.UI_TEST_SKIP)!.run!], {
        cwd: dir, env: { PATH: process.env.PATH, ARGS: args, RUNNER_TEMP: dir, UI_TEST_SKIP: skip, PART: String(part) }, encoding: "utf8",
      });
      return { code: r.status, names: readFileSync(args, "utf8").trim().split("\n").filter(Boolean), out: r.stdout + r.stderr };
    }
    it("the parts together pass every UI test but the chat send test to ui-test.sh, each once, by name", () => {
      const runs = ui.strategy!.matrix.part.map((part) => runTests(SEND, part));
      expect(runs.every((r) => r.code === 0 && r.names.length > 10)).toBe(true);
      const folder = join(__dirname, "..", "ios", "HealthRoadmapUITests");
      const every = readdirSync(folder).filter((f) => f.endsWith(".swift")).flatMap((f) =>
        [...readFileSync(join(folder, f), "utf8").matchAll(/func (test[A-Za-z0-9_]+)\(/g)].map((m) => `${f.slice(0, -6)}/${m[1]}`));
      expect(every).toContain(SEND);
      expect(runs.flatMap((r) => r.names).sort()).toEqual(every.filter((n) => n !== SEND).sort());
    });
    it("the skipped test is the one that taps Send", () => {
      const swift = readCode(join(__dirname, "..", "ios", "HealthRoadmapUITests", "ChatKeyboardUITests.swift"));
      const senders = swift.split(/\bfunc /).filter(body => body.includes('app.buttons["Send"].tap()'));
      expect(senders.map(body => body.split("(")[0])).toEqual([SEND.split("/")[1]]);
    });
    it("a skipped name that is no UI test any more fails the run before any test starts", () => {
      const r = runTests("ChatKeyboardUITests/testRenamed");
      expect(r.code).not.toBe(0);
      expect(r.names).toEqual([]);
      expect(r.out).toContain("UI_TEST_SKIP names ChatKeyboardUITests/testRenamed, which is no UI test now");
    });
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

describe("nightly iOS unit tests (US-64 AC53)", () => {
  const unit = wf.jobs["unit-tests"];
  const step = (name: string) => unit.steps.find((s) => s.name === name)!;

  it("runs test.sh once per time zone on the UI job's machine setup, with time to report", () => {
    expect(unit).toMatchObject({ "runs-on": "xcode-27", "timeout-minutes": 90, strategy: { "fail-fast": false, "max-parallel": 1,
      matrix: { include: [{ zone: "UTC", key: "utc" }, { zone: "Pacific/Auckland", key: "auckland" }] } } });
    expect(unit.permissions).toBeUndefined();
    expect(unit.steps.slice(0, 6)).toEqual(ui.steps.slice(0, 6));
    expect(step("Every unit test in one time zone")).toEqual({
      name: "Every unit test in one time zone", run: "ios/scripts/test.sh",
      env: { HR_SIM_IGNORE_LOAD: "1", HR_SIM_ALLOW_SECOND: "1", HR_SIM_IDLE_MIN: "0", HR_SIM_RUN_LIMIT_SECONDS: "4800",
        HR_TEST_ZONES: "${{ matrix.zone }}", TEST_RUNNER_HR_HOSTED_MAC: "1" },
    });
  });

  it.each([
    ["names each failed test once", "x.swift:1: error: -[A.B testOne] : XCTAssert failed\nx.swift:2: error: -[A.B testOne] : again\nTest Case '-[A.B testTwo]' passed\n", "utc=unit tests in UTC: -[A.B testOne]  "],
    ["says so when no test was named", null, "utc=unit tests in UTC: none named (the build, the simulator or the time limit failed first) "],
  ])("a failed zone %s", (_name, log, expected) => {
    const dir = mkdtempSync(join(tmpdir(), "ios-unit-"));
    mkdirSync(join(dir, "ios/build"), { recursive: true });
    if (log) writeFileSync(join(dir, "ios/build/test-output.txt"), log);
    const output = join(dir, "output");
    const r = spawnSync("bash", ["-e", "-c", step("Name the failed tests").run!], {
      cwd: dir, env: { PATH: process.env.PATH, ZONE: "UTC", KEY: "utc", GITHUB_OUTPUT: output }, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(`${expected}\n`);
  });

  it("each zone's names reach the report", () => {
    expect(report.steps[0].env!.FAILED).toContain("needs.unit-tests.outputs.utc }}${{ needs.unit-tests.outputs.auckland");
    expect(runReport([], "unit tests in UTC: -[A.B testOne] ").all).toContain("Failed tests: unit tests in UTC: -[A.B testOne]");
  });
});
