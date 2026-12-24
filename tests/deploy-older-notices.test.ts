// US-46 AC23: a verified deploy closes the older open "🚀 Deploying: " notices, and only those. Runs the
// real verify-live step from deploy.yml under a fake `gh` (real jq).
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "deploy.yml"), "utf8")) as {
  jobs: Record<string, { permissions: Record<string, string>; steps: { name?: string; if?: string; run?: string; "timeout-minutes"?: number; "continue-on-error"?: boolean; env?: Record<string, string> }[] }>;
};
const steps = wf.jobs["verify-live"].steps;
const step = steps.find((s) => s.name?.startsWith("Close older Deploying notices"));

const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$1 $2" in
  "issue close") [ "$3" != "$FAILCLOSE" ]; exit;;
  "api --paginate") [ "$FAILLIST" = 1 ] && { echo "HTTP 502" >&2; exit 1; }
    case "$3" in "repos/o/r/issues?state=open&creator=github-actions%5Bbot%5D&per_page=100") jq -r "$5" "$SCEN/issues";; *) exit 9;; esac;;
  "api repos/o/r/actions/runs/"*) jq -er --arg id "\${2##*/}" '.[$id] // error("HTTP 404")' "$SCEN/runs";;
  *) exit 9;;
esac
`;
const BOT = "github-actions[bot]";
const notice = (number: number, run: number, over: object = {}, surfaces = "all") => ({ number, title: `🚀 Deploying: Fix ${number}`, user: { login: BOT },
  body: `See https://github.com/x/y/actions/runs/5\nSurfaces: ${surfaces} · commit \`a\`\nTo veto: https://x/o/r/actions/runs/${run}\n`, ...over });

function close(issues: object[], runs: Record<string, string>, env: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "older-notices-"));
  // Some Macs have no `timeout`.
  for (const [f, text] of [["gh", FAKE_GH], ["timeout", "#!/bin/sh\nshift\nexec \"$@\"\n"]]) { writeFileSync(join(dir, f), text); chmodSync(join(dir, f), 0o755); }
  for (const [f, v] of Object.entries({ issues, runs })) writeFileSync(join(dir, f), JSON.stringify(v));
  writeFileSync(join(dir, "log"), "");
  writeFileSync(join(dir, "step.sh"), step!.run!);
  const r = spawnSync("bash", ["-e", join(dir, "step.sh")], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, SCEN: dir, LOG: join(dir, "log"),
    GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://x", GITHUB_RUN_ID: "900", ISSUE: "50", SURFACES: "all", ...env } });
  const calls = readFileSync(join(dir, "log"), "utf8");
  return { code: r.status, out: r.stdout + r.stderr, calls, closed: [...calls.matchAll(/^issue close (\d+) -R o\/r/gm)].map((m) => Number(m[1])) };
}

describe("a verified deploy closes the older Deploying notices (US-46 AC23)", () => {
  it("closes each older notice whose run has ended, and names both runs", () => {
    const r = close([notice(40, 800), notice(30, 700)], { 800: "completed", 700: "completed" });
    expect([r.code, r.closed]).toEqual([0, [40, 30]]);
    expect(r.calls).toContain("Its own run ended without closing it: https://x/o/r/actions/runs/800. The later one: https://x/o/r/actions/runs/900");
  });

  it.each([
    ["a newer deploy's notice", notice(60, 950)],
    ["this deploy's own notice", notice(50, 900)],
    ["another author's look-alike", notice(40, 800, { user: { login: "someone" } })],
    ["another bot issue", notice(40, 800, { title: "⚠️ Stranded branches" })],
    ["a title that only mentions one", notice(40, 800, { title: "Re: 🚀 Deploying: Fix 40" })],
    ["a notice whose body names no run", notice(40, 800, { body: null })],
    ["a notice whose run cannot be read", notice(40, 404)],
  ])("leaves %s open", (_, issue) => {
    const r = close([issue, notice(30, 700)], { 700: "completed", 800: "completed", 950: "completed", 900: "in_progress" });
    expect([r.code, r.closed]).toEqual([0, [30]]);
  });

  it.each(["in_progress", "queued", "waiting", "pending"])("leaves a notice open while its run is %s", (status) => {
    expect(close([notice(40, 800)], { 800: status }).closed).toEqual([]);
  });

  it("closes the notice an earlier attempt of this same run opened", () => {
    expect(close([notice(40, 900)], { 900: "in_progress" }).closed).toEqual([40]);
  });

  it("a deploy of one surface closes only notices for that surface", () => {
    const issues = [notice(40, 800), notice(39, 800, {}, "fly-only"), notice(38, 800, {}, "shopify-only")];
    expect(close(issues, { 800: "completed" }, { SURFACES: "fly-only" }).closed).toEqual([39]);
    expect(close(issues, { 800: "completed" }).closed).toEqual([40, 39, 38]);
  });

  it("a GitHub error warns and never fails the verified deploy", () => {
    const list = close([notice(40, 800)], { 800: "completed" }, { FAILLIST: "1" });
    expect([list.code, list.closed]).toEqual([0, []]);
    expect(list.out).toContain("::warning::Could not list");
    const one = close([notice(40, 800), notice(30, 800)], { 800: "completed" }, { FAILCLOSE: "40" });
    expect([one.code, one.closed]).toEqual([0, [40, 30]]);
    expect(one.out).toContain("::warning::Could not close #40");
  });

  it("runs last, after this deploy's own notice is closed, with the gate's issue number", () => {
    expect(steps.at(-1)).toBe(step);
    expect(steps.at(-2)!.name).toMatch(/^Close veto-window issue/);
    expect([step!["timeout-minutes"], step!["continue-on-error"]]).toEqual([5, true]); // a hang cannot turn the deploy red
    expect(step!.if).toBe("needs.gate.outputs.notify_issue != ''");
    expect(step!.env).toMatchObject({ ISSUE: "${{ needs.gate.outputs.notify_issue }}", SURFACES: "${{ inputs.surfaces }}" });
    expect(wf.jobs["verify-live"].permissions).toEqual({ contents: "read", issues: "write", actions: "read" });
  });
});
