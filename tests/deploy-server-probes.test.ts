// US-46 AC25: the Deploy's last check asks both servers, twice at most. Runs the real step under a fake `node` and `sleep`.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "deploy.yml"), "utf8")) as {
  jobs: Record<string, { steps: { if?: string; run?: string }[] }>;
};
const steps = wf.jobs["verify-live"].steps;
const at = (tool: string) => steps.findIndex((s) => s.run?.includes(tool));
const step = steps[at("tools/server-probes.mjs")];

function run(...answers: number[]) {
  const dir = mkdtempSync(join(tmpdir(), "server-probes-"));
  const log = join(dir, "log");
  writeFileSync(log, "");
  writeFileSync(join(dir, "answers"), answers.join("\n") + "\n");
  writeFileSync(join(dir, "node"), `#!/bin/sh\necho "node $*" >> "${log}"\nn=$(grep -c node "${log}")\nexit $(sed -n "\${n}p" "${dir}/answers")\n`);
  writeFileSync(join(dir, "sleep"), `#!/bin/sh\necho "sleep $*" >> "${log}"\n`);
  for (const name of ["node", "sleep"]) chmodSync(join(dir, name), 0o755);
  const r = spawnSync("bash", ["-e", "-c", step.run!], { env: { PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
  return { code: r.status, calls: readFileSync(log, "utf8").trim().split("\n"), out: r.stdout };
}
const ASK = "node tools/server-probes.mjs";

describe("US-46 AC25: a Deploy that ships a server asks both servers", () => {
  it("passes on the first good answer", () => {
    expect(run(0)).toMatchObject({ code: 0, calls: [ASK] });
  });
  it("one dropped answer is asked again after 30 seconds and passes with a warning", () => {
    const r = run(1, 0);
    expect(r).toMatchObject({ code: 0, calls: [ASK, "sleep 30", ASK] });
    expect(r.out).toContain("::warning::");
  });
  it("two bad answers fail the job", () => {
    const r = run(1, 1);
    expect(r).toMatchObject({ code: 1, calls: [ASK, "sleep 30", ASK] });
    expect(r.out).toContain("::error::");
  });
  it("runs after a failed page check, before the notice closes, and not for a theme-only Deploy", () => {
    expect(step.if).toBe("${{ !cancelled() && inputs.surfaces != 'shopify-only' }}");
    expect(at("tools/server-probes.mjs")).toBe(at("tools/webkit-verify.mjs") + 1);
  });
});
