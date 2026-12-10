// US-46 AC13: a push to main that changes a workflow file alerts Brad, and a push by any
// other actor also disables the changed workflows and cancels their runs. Runs the real
// step from the parsed workflow-integrity.yml under a fake `gh`, as auto-ship-claim7 does.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

type Step = { if?: string; run?: string; "continue-on-error"?: boolean };
type Workflow = { on: { push: { branches: string[]; paths: string[] } }; jobs: Record<string, { if?: string; "continue-on-error"?: boolean; steps: Step[] }> };
const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "workflow-integrity.yml"), "utf8")) as Workflow;

// ci.yml changed in the push, pages.yml did not; the listing is what the step's --jq returns.
const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$1 $2" in
  "api repos/o/r/contents/.github/workflows?ref=after") echo '[{"path":".github/workflows/ci.yml","sha":"n1"},{"path":".github/workflows/pages.yml","sha":"p"}]';;
  "api repos/o/r/contents/.github/workflows?ref=before") echo '[{"path":".github/workflows/ci.yml","sha":"o1"},{"path":".github/workflows/pages.yml","sha":"p"}]';;
  "issue list") echo '[]';;
  "run list") echo 55;;
esac
exit 0
`;

function runPush(actor: string) {
  const steps = wf.jobs.check.steps.filter((s) => s.run?.includes("gh workflow disable"));
  expect(steps).toHaveLength(1);
  const dir = mkdtempSync(join(tmpdir(), "wf-integrity-"));
  const bin = join(dir, "bin");
  const log = join(dir, "calls.log");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(log, "");
  writeFileSync(join(dir, "step.sh"), steps[0].run!);
  const r = spawnSync("bash", ["-e", join(dir, "step.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, ACTOR: actor, EVENT: "push", BEFORE: "before",
      GITHUB_SHA: "after", GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://x" },
    encoding: "utf8",
  });
  return { code: r.status, calls: readFileSync(log, "utf8") };
}

const lines = (calls: string, prefix: string) => calls.split("\n").filter((l) => l.startsWith(prefix));

describe("workflow-integrity push check (US-46 AC13)", () => {
  it("runs on every push to main that touches a workflow, in a step and job with no condition", () => {
    expect(wf.on.push).toEqual({ branches: ["main"], paths: [".github/workflows/**"] });
    expect(wf.jobs.check.if).toBeUndefined();
    expect(wf.jobs.check["continue-on-error"]).toBeUndefined();
    const step = wf.jobs.check.steps.find((s) => s.run?.includes("gh workflow disable"))!;
    expect(step.if).toBeUndefined();
    expect(step["continue-on-error"]).toBeUndefined();
  });

  it("a push by another actor disables the changed workflow, cancels its run and alerts Brad", () => {
    const r = runPush("someone-else");
    expect(r.code).toBe(0);
    expect(lines(r.calls, "workflow disable")).toEqual(["workflow disable ci.yml -R o/r"]);
    expect(lines(r.calls, "run cancel")).toEqual(["run cancel 55 -R o/r"]);
    expect(r.calls).toContain("issue create -R o/r --title 🚨 SECURITY: workflow files changed on main --assignee DrBradStanfield");
    expect(r.calls).toContain("Auto-DISABLED: ci.yml");
  });

  it("a push as DrBradStanfield alerts Brad and disables nothing", () => {
    const r = runPush("DrBradStanfield");
    expect(r.code).toBe(0);
    expect(lines(r.calls, "workflow disable")).toEqual([]);
    expect(lines(r.calls, "run cancel")).toEqual([]);
    expect(r.calls).toContain("pushed as **DrBradStanfield**");
  });
});
