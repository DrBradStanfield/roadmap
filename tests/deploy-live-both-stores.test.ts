// US-46 AC22: the deploy's live WebKit check covers both stores' tool pages, not only the first.
// Runs the real verify-live step under a fake `node` that records each WEBKIT_VERIFY_URL and
// fails for the URLs the case names: both stores always run, and a failure on either fails the step.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "deploy.yml"), "utf8")) as {
  jobs: Record<string, { steps: { name?: string; run?: string; env?: unknown }[] }>;
};
const step = wf.jobs["verify-live"].steps.find((s) => s.run?.includes("node tools/webkit-verify.mjs"))!;
const EDU = "https://drstanfield.com/pages/roadmap";
const COMMERCE = "https://microvitamin.com/pages/health-plan";

function run(failing: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "live-stores-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "calls.log");
  writeFileSync(log, "");
  writeFileSync(join(bin, "node"), `#!/bin/sh\necho "$WEBKIT_VERIFY_URL $*" >> "$LOG"\ncase " $FAILING " in *" $WEBKIT_VERIFY_URL "*) exit 1;; esac\nexit 0\n`);
  chmodSync(join(bin, "node"), 0o755);
  writeFileSync(join(dir, "step.sh"), step.run!);
  const r = spawnSync("bash", ["-e", join(dir, "step.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, FAILING: failing.join(" ") }, encoding: "utf8",
  });
  return { code: r.status, calls: readFileSync(log, "utf8").trim().split("\n"), out: r.stdout + r.stderr };
}

describe("verify-live checks both stores (US-46 AC22)", () => {
  it("runs the check once per store, the first store first, and passes when both pass", () => {
    const r = run([]);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([`${EDU} tools/webkit-verify.mjs`, `${COMMERCE} tools/webkit-verify.mjs`]);
  });
  it("a failure on either store fails the step, names it, and still checks the other", () => {
    for (const bad of [EDU, COMMERCE]) {
      const r = run([bad]);
      expect(r.code).toBe(1);
      expect(r.calls).toHaveLength(2);
      expect(r.out).toContain(`::error::Live WebKit smoke failed on: ${bad}`);
    }
    const both = run([EDU, COMMERCE]);
    expect(both.code).toBe(1);
    expect(both.out).toContain(`failed on: ${EDU} ${COMMERCE}`);
  });
  it("the step sets no URL of its own that would override the loop's", () => {
    expect(step.env).toBeUndefined();
  });
});
