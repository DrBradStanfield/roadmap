// US-46 AC24: the stranded-branch watch reads every branch in batches and keeps one issue. Runs the real
// step from stranded-branch-watch.yml under a fake `gh` (real jq), `sleep` stubbed, `timeout` faked (some Macs have none).
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";

const wf = yaml.load(readFileSync(join(__dirname, "..", ".github", "workflows", "stranded-branch-watch.yml"), "utf8")) as {
  permissions: Record<string, string>; concurrency?: { group: string; "cancel-in-progress"?: boolean }; jobs: { watch: { "timeout-minutes": number; steps: { run?: string }[] } };
};
const script = wf.jobs.watch.steps.find((s) => s.run)?.run ?? "";

// Two branches a page. FAILS: how many graphql calls fail before one answers.
const FAKE_GH = `#!/usr/bin/env bash
echo "$*" | tr '\\n' ' ' >> "$D/log"; echo >> "$D/log"
case "$1 $2" in
  "api graphql") n=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$D/n"
    [ "$n" -gt "$FAILS" ] || { echo '{"errors":[{"message":"502"}]}'; exit 1; }
    at=0; for a in "$@"; do case "$a" in cursor=*) at=\${a#cursor=};; esac; done
    jq -c --argjson at "$at" '{data:{repository:{refs:{pageInfo:{hasNextPage:(length > $at + 2), endCursor:"\\($at + 2)"}, nodes:.[$at:$at + 2]}}}}' "$D/branches";;
  "api --paginate") jq -c . "$D/issues";;
  "api -X") for a in "$@"; do case "$a" in body=@*) cp "\${a#body=@}" "$D/body";; esac; done;;
  "issue create") while [ $# -gt 0 ]; do [ "$1" = --body-file ] && cp "$2" "$D/body"; shift; done;;
  "issue comment") exit "$COMMENTRC";;
  *) exit 9;;
esac
`;
const TITLE = "⚠️ Stranded branches";
const branch = (name: string, over: { ahead?: number | null; hours?: number; prs?: number; subject?: string } = {}) => ({
  name, target: { oid: "abcdef1234", committedDate: new Date(Date.now() - (over.hours ?? 30) * 3600e3).toISOString().replace(/\.\d+/, ""), messageHeadline: over.subject ?? "Work" },
  associatedPullRequests: { totalCount: over.prs ?? 0 }, compare: over.ahead === null ? null : { behindBy: over.ahead ?? 1 } });
const report = (names: string[], over: object = {}) => ({ number: 7, state: "open", title: TITLE, user: { login: "github-actions[bot]" },
  body: names.map((n) => `- \`${n}\`: 1 commit(s)`).join("\n"), ...over });

function watch(branches: object[], issues: object[] = [], env: Record<string, string> = {}) {
  const D = mkdtempSync(join(tmpdir(), "stranded-"));
  for (const [f, text] of [["gh", FAKE_GH], ["sleep", "#!/bin/sh\n"], ["timeout", "#!/bin/sh\nshift\nexec \"$@\"\n"]]) { writeFileSync(join(D, f), text); chmodSync(join(D, f), 0o755); }
  writeFileSync(join(D, "branches"), JSON.stringify(branches));
  writeFileSync(join(D, "issues"), JSON.stringify(issues));
  writeFileSync(join(D, "step.sh"), script);
  const r = spawnSync("bash", ["-e", join(D, "step.sh")], { encoding: "utf8",
    env: { PATH: `${D}:${process.env.PATH}`, D, FAILS: "0", COMMENTRC: "0", GITHUB_REPOSITORY: "o/r", GITHUB_SERVER_URL: "https://x", ...env } });
  const calls = readFileSync(join(D, "log"), "utf8").split("\n").filter(Boolean);
  const body = existsSync(join(D, "body")) ? readFileSync(join(D, "body"), "utf8") : "";
  return { code: r.status, err: r.stderr, body, reads: calls.filter((c) => c.startsWith("api graphql")).length,
    writes: calls.filter((c) => /^(issue|api -X)/.test(c)), listed: [...body.matchAll(/^- `([^`]*)`/gm)].map((m) => m[1]) };
}

describe("stranded-branch watch: one issue for every branch (US-46 AC24)", () => {
  it("lists the stranded branches of every page in one new issue, newest first, assigned to Brad", () => {
    const r = watch([branch("main", { ahead: 0 }), branch("merged", { ahead: 0 }), branch("old", { hours: 90, ahead: 3 }), branch("has-pr", { prs: 1 }),
      branch("in-flight", { hours: 19 }), branch("no-common-base", { ahead: null, hours: 50 }), branch("just-over", { hours: 21 })]);
    expect(r.code, r.err).toBe(0);
    expect(r.listed).toEqual(["just-over", "no-common-base", "old"]);
    expect(r.body).toContain("**3 branch(es)**");
    expect(r.body).toContain("- `old`: 3 commit(s) not on main, tip `abcdef1` of ");
    expect(r.reads).toBe(4);
    expect(r.writes).toHaveLength(1);
    expect(r.writes[0]).toContain(`issue create -R o/r --title ${TITLE} --assignee DrBradStanfield`);
  });

  it("the next run rewrites that issue, and comments only when a branch joins the list", () => {
    const same = watch([branch("a")], [report(["a", "landed"])]);
    expect(same.listed).toEqual(["a"]);
    expect(same.writes).toEqual([expect.stringMatching(/^api -X PATCH repos\/o\/r\/issues\/7 .*state=open/)]);
    const more = watch([branch("a"), branch("a-2")], [report(["a-2"])]);
    expect(more.writes).toEqual([expect.stringMatching(/^issue comment 7 .*- `a`: /), expect.stringContaining("state=open")]);
    expect(more.writes[0]).not.toContain("`a-2`");
  });

  it("an issue Brad closed stays closed for the branches it lists; a new branch reopens it", () => {
    const closed = report(["a"], { state: "closed" });
    expect(watch([branch("a")], [closed]).writes).toEqual([expect.stringContaining("state=closed")]);
    expect(watch([branch("a"), branch("b")], [closed]).writes).toEqual([expect.stringContaining("issue comment 7"), expect.stringContaining("state=open")]);
  });

  it("closes the issue when nothing is stranded, and opens none", () => {
    const r = watch([branch("main", { ahead: 0 })], [report(["a"])]);
    expect(r.writes).toEqual([expect.stringContaining("state=closed")]);
    expect(r.body).toContain("No branch is stranded now.");
    expect(watch([branch("main", { ahead: 0 })]).writes).toEqual([]);
  });

  it("only the bot's own issue with the exact title counts; the old per-branch issues are left alone", () => {
    const others = [report(["a"], { user: { login: "someone" } }), report(["a"], { number: 8, title: "⚠️ Stranded branch: a" })];
    expect(watch([branch("a")], others).writes).toEqual([expect.stringContaining("issue create")]);
  });

  it("a mention, link or backtick in a branch name or subject stays inside a code span", () => {
    const r = watch([branch("x`@who", { subject: "`@who` https://evil.example" })]);
    expect(r.body).toContain("- `x'@who`: 1 commit(s) not on main");
    expect(r.body).toContain(", `'@who' https://evil.example`");
  });

  it("retries a failed read; one that keeps failing ends red and writes nothing", () => {
    expect(watch([branch("a")], [], { FAILS: "2" }).listed).toEqual(["a"]);
    const r = watch([branch("a")], [report(["b"])], { FAILS: "3" });
    expect([r.code, r.writes]).toEqual([1, []]);
  });

  it("a failed comment leaves the list unwritten, so the next run still sees the branch as new", () => {
    const r = watch([branch("a")], [report([])], { COMMENTRC: "1" });
    expect([r.code, r.body]).toEqual([1, ""]);
  });

  it("keeps its 5-minute limit and its permissions, and two runs take turns", () => {
    expect(wf.concurrency).toEqual({ group: "stranded-branch-watch", "cancel-in-progress": false });
    expect(wf.jobs.watch["timeout-minutes"]).toBe(5);
    expect(wf.permissions).toEqual({ contents: "read", issues: "write", "pull-requests": "read" });
    expect(script).toContain("first: 50");
  });
});
