// US-46 AC5: auto-ship claim 7 (update a behind branch, re-test, merge at the
// new sha). Runs the real merge-step bash from auto-ship.yml under a fake `gh`
// that answers from a scenario file, with `sleep` stubbed out.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import yaml from "js-yaml";
import { describe, expect, it } from "vitest";
import { evalExpr } from "./gh-expr";

const WORKFLOW = join(__dirname, "..", ".github", "workflows", "auto-ship.yml");

// The script of the one step in the parsed `ship` job that merges; it runs whenever the job does.
function stepScript(text: string = readFileSync(WORKFLOW, "utf8")): string {
  const wf = yaml.load(text) as { jobs: { ship: { steps: { if?: string; run?: string }[] } } };
  const steps = wf.jobs.ship.steps.filter((s) => s.run?.includes("gh pr merge"));
  expect(steps).toHaveLength(1);
  expect(steps[0].if).toBeUndefined();
  return steps[0].run!;
}

const FAKE_GH = `#!/usr/bin/env bash
echo "$*" >> "$LOG"
q() { jq -r "$1" "$SCEN"; }
case "$1" in
  issue) if [ "$2" = create ]; then touch "$LOG.issued"; while [ $# -gt 0 ]; do [ "$1" = --body ] && printf '%s' "$2" > "$LOG.body"; shift; done; echo "https://x/issues/99"; fi; exit 0;;
  pr) [ "$2" = merge ] && touch "$LOG.merged"; exit 0;;
  workflow) [ "$2" = run ] && [ "$3" = deploy.yml ] && [ "$(q .failDeploy)" = true ] && exit 1
    [ "$2" = run ] && [ "$3" = ci.yml ] && [ "$(q .failMainCi)" = true ] && exit 1
    [ "$2" = run ] && [ "$3" = pages.yml ] && [ "$(q .failPages)" = true ] && exit 1; exit 0;;
esac
shift; [ "$1" = --paginate ] && shift; p=\${1#repos/o/r/}; shift; jqe=""
while [ $# -gt 0 ]; do case "$1" in --jq) jqe=$2; shift 2;; -f) shift 2;; *) shift;; esac; done
upd=0; [ -f "$LOG.updated" ] && upd=1
out() { if [ -n "$jqe" ]; then jq -r "$jqe"; else cat; fi; }
case "$p" in
  pulls/7/update-branch) touch "$LOG.updated"; echo '{}';;
  pulls/7/commits*) [ "$(q .commitsError)" = true ] && { echo "HTTP 502" >&2; exit 1; }
    jq -c '.commits // [{sha:.head,author:{login:"DrBradStanfield"}}]' "$SCEN" | out;;
  pulls/7/files*) [ "$(q .filesError)" = true ] && { echo "HTTP 502" >&2; exit 1; }
    jq -c '.prFiles // []' "$SCEN" | out;;
  pulls/7) k=0; [ -f "$LOG.merged" ] && { k=$(( $(cat "$LOG.reads" 2>/dev/null || echo 0) + 1 )); echo "$k" > "$LOG.reads"; }
    [ -f "$LOG.merged" ] && { [ "$(q .failMergeRead)" = true ] || [ "$k" -le "$(q '.failMergeReads // 0')" ]; } && { echo "HTTP 502" >&2; exit 1; }
    m=0; [ -f "$LOG.merged" ] && [ "$(q .staleMergeRead)" != true ] && [ "$k" -gt "$(q '.staleMergeReads // 0')" ] && m=1
    ph=start; grep -qx "sleep 1800" "$LOG" && ph=window; [ $upd = 1 ] && ph=updated
    # US-46 AC21: the PR's labels, as they stand at this read (opted in unless the scenario says otherwise).
    iss=0; [ -f "$LOG.issued" ] && iss=1; cmp=$(cat "$LOG.cmp" 2>/dev/null || echo 0)
    jq -c --argjson u $upd --argjson m $m --argjson i $iss --argjson c "$cmp" --arg ph $ph '{state:"open",merged:($m==1),title:"t",body:(.prBody // "b"),user:{login:"u"},
    labels:(if $u==1 and has("labelsAfterUpdate") then .labelsAfterUpdate
      elif has("labelsAfterCompare") and $c >= .labelsAfterCompare.n then .labelsAfterCompare.labels
      elif $i==1 and has("labelsInWindow") then .labelsInWindow
      elif has("labels") then .labels else [{name:"auto-ship"}] end),
    commits:(.prCommitCount // ((.commits // [1]) | length)), merge_commit_sha:.mergeSha,
    changed_files:(.prChangedFiles // ((.prFiles // []) | length)),
    head:{ref:"claude/x",repo:{full_name:"o/r"},sha:(if $u==1 then .newSha else .head end)}} * ((.pr // {})[$ph] // {})' "$SCEN" | out;;
  issues/7/comments*) jq -c '.comments // [{user:{type:"Bot",login:"github-actions[bot]"},body:("VERDICT: APPROVE "+.head)}]' "$SCEN" | out;;
  commits/main) jq -c '{sha:.main}' "$SCEN" | out;;
  commits/*/check-runs*) sha=\${p#commits/}; sha=\${sha%%/*}
    jq -c --arg s "$sha" 'if $s==.head then {check_runs:[{app:{slug:"github-actions"},conclusion:"success",check_suite:{id:1}}]}
      elif .testNew=="none" then {check_runs:[]}
      else {check_runs:[{app:{slug:"github-actions"},conclusion:.testNew,check_suite:{id:2}}]} end' "$SCEN" | out;;
  commits/*) jq -c '{parents:(.newCommit.parents|map({sha:.})),commit:{verification:{verified:.newCommit.verified}},committer:{login:.newCommit.login}}' "$SCEN" | out;;
  compare/*...main) left=\${p#compare/}; left=\${left%%...*}
    jq -c --arg b "$left" '{status:(if ((.mainAncestors // []) | index($b)) != null then "ahead" else "diverged" end)}' "$SCEN" | out;;
  compare/*) left=\${p#compare/}; left=\${left%%...*}
    if [ "$left" = "$(q .main)" ]; then echo $(( $(cat "$LOG.cmp" 2>/dev/null || echo 0) + 1 )) > "$LOG.cmp"; jq -c --argjson u $upd '{behind_by:(if $u==1 then 0 else .behind end)}' "$SCEN" | out
    else jq -c '{files:[{filename:(if .workflowTouched then ".github/workflows/ci.yml" else "a.ts" end)}]}' "$SCEN" | out; fi;;
  actions/runs*) jq -c '{workflow_runs:[{path:(.runsPath // ".github/workflows/ci.yml")}]}' "$SCEN" | out;;
  *) echo "unexpected: $p" >&2; exit 9;;
esac
`;

const base = {
  head: "aaaa", main: "bbbb", newSha: "cccc", behind: 0, workflowTouched: false,
  testNew: "success", failDeploy: false, failPages: false, mergeSha: "9".repeat(40),
  // The real reviewer's comment: claude-code-action posts as claude[bot] (US-46 AC8).
  comments: [{ user: { type: "Bot", login: "claude[bot]" }, body: "All ACs hold.\n\nVERDICT: APPROVE aaaa" }],
  newCommit: { parents: ["aaaa", "bbbb"], verified: true, login: "web-flow" },
};

function run(over: Record<string, unknown>, script: string = stepScript()) {
  const dir = mkdtempSync(join(tmpdir(), "autoship-"));
  const bin = join(dir, "bin");
  const log = join(dir, "calls.log");
  const scen = join(dir, "scen.json");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), FAKE_GH);
  writeFileSync(join(bin, "sleep"), "#!/bin/sh\necho \"sleep $1\" >> \"$LOG\"\n");
  chmodSync(join(bin, "gh"), 0o755);
  chmodSync(join(bin, "sleep"), 0o755);
  writeFileSync(log, "");
  writeFileSync(scen, JSON.stringify({ ...base, ...over }));
  writeFileSync(join(dir, "step.sh"), script);
  const r = spawnSync("bash", [join(dir, "step.sh")], {
    env: { PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: "x", PR: "7", GITHUB_REPOSITORY: "o/r",
      GITHUB_SERVER_URL: "https://x", LOG: log, SCEN: scen },
    encoding: "utf8",
  });
  const issueBody = existsSync(`${log}.body`) ? readFileSync(`${log}.body`, "utf8") : "";
  return { code: r.status, calls: readFileSync(log, "utf8"), out: r.stdout + r.stderr, issueBody };
}

const merged = (c: string) => c.split("\n").filter((l) => l.startsWith("pr merge"));
const closed = (c: string) => c.split("\n").filter((l) => l.startsWith("issue close"));

describe("auto-ship claim 7 (US-46 AC5)", { timeout: 60_000 }, () => {
  it("a: not behind merges at the original sha", () => {
    const r = run({});
    expect(r.code).toBe(0);
    expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    expect(r.calls).not.toContain("update-branch");
  });
  it("b: behind, web-flow merge commit, test green merges at the new sha", () => {
    const r = run({ behind: 1 });
    expect(r.code).toBe(0);
    expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit cccc"]);
  });
  it("c: wrong parents skips without merging", () => {
    const r = run({ behind: 1, newCommit: { ...base.newCommit, parents: ["aaaa", "zzzz"] } });
    expect(merged(r.calls)).toEqual([]);
    expect(closed(r.calls)[0]).toContain("branch changed during update");
  });
  it("d: right parents but not verified web-flow skips", () => {
    for (const newCommit of [{ ...base.newCommit, login: "someone" }, { ...base.newCommit, verified: false }]) {
      const r = run({ behind: 1, newCommit });
      expect(merged(r.calls)).toEqual([]);
      expect(closed(r.calls)[0]).toContain("branch changed during update");
    }
  });
  it("e: main touched workflow files skips before any update call", () => {
    const r = run({ behind: 1, workflowTouched: true });
    expect(r.calls).not.toContain("update-branch");
    expect(merged(r.calls)).toEqual([]);
    expect(closed(r.calls)[0]).toContain("update needs workflow-file changes");
  });
  it("f: test failed after update exits 0 without merging", () => {
    const r = run({ behind: 1, testNew: "failure" });
    expect(r.code).toBe(0);
    expect(merged(r.calls)).toEqual([]);
  });
  it("g: test still pending after update exits 1 and closes the issue", () => {
    const r = run({ behind: 1, testNew: "none" });
    expect(r.code).toBe(1);
    expect(merged(r.calls)).toEqual([]);
    expect(closed(r.calls)).toHaveLength(1);
  });
  it("h: deploy dispatch failing after merge says Merged, not NOT merged", () => {
    const r = run({ failDeploy: true });
    expect(r.code).not.toBe(0);
    expect(merged(r.calls)).toHaveLength(1);
    const c = closed(r.calls).join("\n");
    expect(c).toContain("Merged aaaa, but dispatching deploy.yml failed");
    expect(c).not.toContain("NOT merged");
  });
  it("i: unreadable behind_by skips instead of counting as not behind", () => {
    const r = run({ behind: null });
    expect(merged(r.calls)).toEqual([]);
    expect(closed(r.calls)[0]).toContain("could not compare with main");
  });
  // US-46 AC7: a comment counts only when exactly one line contains "VERDICT:",
  // that line is the head-sha APPROVE, and no line has "verdict ... reject" in any
  // case. The reviewer is told to choose between the two verdict lines, so a
  // REJECT that repeats the APPROVE line must not ship, while a branch link or a
  // prose "Verdict: approve." written next to the verdict is fine.
  describe("verdict comment (US-46 AC7)", () => {
    const bot = (body: string, login = "claude[bot]") => ({ user: { type: "Bot", login }, body });
    const header = "**Claude finished @u's task in 1m 20s** —— [View job](https://x/runs/1)\n\n---\n";
    const refused = (comments: unknown[]) => {
      const r = run({ comments });
      expect(r.code).toBe(0);
      expect(merged(r.calls)).toEqual([]);
      expect(r.out).toContain("No trusted APPROVE verdict for aaaa");
    };

    it("the action's comment ending in the APPROVE line merges", () => {
      const r = run({ comments: [bot(`${header}All ACs hold.\n\nVERDICT: APPROVE aaaa\n`)] });
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("an older REJECT comment does not block a later clean APPROVE comment", () => {
      const r = run({ comments: [bot("VERDICT: REJECT — no test"), bot("Fixed.\n\nVERDICT: APPROVE aaaa")] });
      expect(merged(r.calls)).toHaveLength(1);
    });
    it("a REJECT that quotes the APPROVE line inside a sentence is not an approval", () => {
      refused([bot(`${header}I must end with "VERDICT: APPROVE aaaa" or a reject.\n\nVERDICT: REJECT — edits ci.yml`)]);
    });
    it("a REJECT that repeats the APPROVE line on its own line is not an approval", () => {
      refused([bot("VERDICT: APPROVE aaaa\n\nVERDICT: REJECT — edits ci.yml")]);
    });
    it("an APPROVE followed by the reviewer's branch-link line merges", () => {
      for (const footer of [" · branch `claude/x`", "--- · branch [`claude/x`](https://x/tree/claude/x)"]) {
        const r = run({ comments: [bot(`${header}All ACs hold.\n\nVERDICT: APPROVE aaaa\n${footer}`)] });
        expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
      }
    });
    it("a prose 'Verdict: approve.' summary above the APPROVE line merges", () => {
      const r = run({ comments: [bot(`${header}**Verdict: approve.** No defects at \`aaaa\`.\n\nVERDICT: APPROVE aaaa`)] });
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("a lowercase 'Verdict: reject' line next to the APPROVE line is not an approval", () => {
      refused([bot(`${header}Verdict: reject, AC2 fails\n\nVERDICT: APPROVE aaaa`)]);
      refused([bot(`${header}VERDICT REJECT, AC2 fails\n\nVERDICT: APPROVE aaaa`)]);
    });
    it("a 'Verdict: reject' in Markdown emphasis next to the APPROVE line is not an approval", () => {
      for (const reject of ["_reject_", "__reject__", "*reject*", "**reject**", "___reject___"]) {
        refused([bot(`${header}Verdict: ${reject}\n\nVERDICT: APPROVE aaaa`)]);
      }
      refused([bot(`${header}**Verdict**: __REJECT__ (AC2 fails)\n\nVERDICT: APPROVE aaaa`)]);
    });
    it("'the verdict is (still) REJECT' next to the APPROVE line is not an approval", () => {
      // The reviewer's own wording in real REJECT comments.
      refused([bot(`${header}**Result: the code is sound, but the verdict is still REJECT.**\n\nVERDICT: APPROVE aaaa`)]);
      refused([bot(`${header}The verdict was: reject.\n\nVERDICT: APPROVE aaaa`)]);
    });
    it("a verdict line naming another word before 'rejected' still merges", () => {
      const r = run({ comments: [bot(`${header}The verdict is APPROVE; rejected alternatives are listed below.\n\nVERDICT: APPROVE aaaa`)] });
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("a 'verdict' at a line end with 'Rejected' starting the next line still merges", () => {
      const r = run({ comments: [bot(`${header}- [x] Publish verdict\n\n---\n### Rejected alternatives\nNone.\n\nVERDICT: APPROVE aaaa`)] });
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("an APPROVE last line with any other VERDICT text in the comment is not an approval", () => {
      refused([bot("**VERDICT: REJECT** (AC2 contradicted)\n\nVERDICT: APPROVE aaaa")]);
      refused([bot("> VERDICT: APPROVE aaaa\n\nVERDICT: APPROVE aaaa")]);
    });
    it("who may approve and the sha pin are unchanged", () => {
      refused([bot("VERDICT: APPROVE aaaa", "someone")]);
      refused([bot("VERDICT: APPROVE bbbb")]);
    });
  });

  // US-46 AC14: every commit on the PR must be authored by DrBradStanfield,
  // checked before the veto issue opens. Anything else, a commit with no
  // linked login, or an API failure refuses without opening an issue.
  describe("commit author gate (US-46 AC14)", () => {
    const brad = (sha: string) => ({ sha, author: { login: "DrBradStanfield" } });
    const issueOpened = (c: string) => c.split("\n").some((l) => l.startsWith("issue create"));
    const refusedBy = (over: Record<string, unknown>, line: string) => {
      const r = run(over);
      expect(r.code).toBe(0);
      expect(issueOpened(r.calls)).toBe(false);
      expect(merged(r.calls)).toEqual([]);
      expect(r.out).toContain(line);
    };

    it("all-Brad commits, his local merge commit included, open the issue and ship", () => {
      const r = run({ commits: [brad("1111"), brad("2222"), brad("aaaa")] });
      expect(r.code).toBe(0);
      expect(r.calls).toContain("api --paginate repos/o/r/pulls/7/commits?per_page=100");
      expect(issueOpened(r.calls)).toBe(true);
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("one commit by another account refuses, naming the commit and author", () => {
      refusedBy({ commits: [brad("1111"), { sha: "2222", author: { login: "austin" } }, brad("aaaa")] },
        "Commit 2222 authored by austin, not DrBradStanfield — not shipping.");
    });
    it("a commit with no linked GitHub login refuses", () => {
      refusedBy({ commits: [{ sha: "2222", author: null }, brad("aaaa")] },
        "Commit 2222 authored by (none), not DrBradStanfield — not shipping.");
    });
    it("an API error listing commits refuses (fail closed)", () => {
      refusedBy({ commitsError: true }, "Could not list the PR's commits — not shipping");
    });
    it("a list without the head sha refuses", () => {
      refusedBy({ commits: [brad("1111")] }, "Commit list does not include head aaaa — not shipping.");
    });
    it("a list shorter than the PR's commit count refuses (the 250 cap)", () => {
      refusedBy({ commits: [brad("1111"), brad("aaaa")], prCommitCount: 251 }, "Commit list does not hold all 251 commits — not shipping.");
    });

    // Auto-ship's own update-branch merge (claim 7) is authored by
    // github-actions[bot] and committed and signed by GitHub (web-flow); without
    // this exception every later run would refuse that PR forever (#739 aabf6bd3).
    const updateMerge = (over: Record<string, unknown> = {}) => ({
      sha: "eeee", author: { login: "github-actions[bot]" }, committer: { login: "web-flow" },
      commit: { verification: { verified: true } }, parents: [{ sha: "1111" }, { sha: "mmmm" }], ...over,
    });
    it("auto-ship's own GitHub-signed merge of main ships", () => {
      const r = run({ commits: [brad("1111"), updateMerge(), brad("aaaa")], mainAncestors: ["mmmm"] });
      expect(r.code).toBe(0);
      expect(r.calls).toContain("api repos/o/r/compare/mmmm...main --jq .status");
      expect(issueOpened(r.calls)).toBe(true);
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
    });
    it("a github-actions[bot] commit that is not that merge refuses", () => {
      const line = "Commit eeee authored by github-actions[bot], not DrBradStanfield — not shipping.";
      for (const bad of [
        updateMerge({ parents: [{ sha: "1111" }] }),
        updateMerge({ commit: { verification: { verified: false } } }),
        updateMerge({ committer: { login: "DrBradStanfield" } }),
        updateMerge({ parents: [{ sha: "1111" }, { sha: "zzzz" }] }), // second parent not on main
      ]) {
        refusedBy({ commits: [brad("1111"), bad, brad("aaaa")], mainAncestors: ["mmmm"] }, line);
      }
    });
  });

  // US-46 AC6: the notification caps come from jq slices, not `| head`, so
  // pipefail cannot kill the step with 141 when a big body or file list fills the pipe.
  describe("notification truncation (US-46 AC6)", () => {
    const long = "x".repeat(1000);
    const scen = {
      prBody: Array.from({ length: 200 }, (_, i) => `BODYLINE${i} ${long}`).join("\n"),
      prFiles: Array.from({ length: 60 }, (_, i) => ({ filename: `FILE${i}-${long}`, additions: 1, deletions: 2 })),
    };
    const count = (text: string, tag: string) => text.split("\n").filter((l) => l.includes(tag)).length;

    it("completes and the issue body holds exactly 20 body lines and 15 file lines", () => {
      const r = run(scen);
      expect(r.code).toBe(0);
      expect(merged(r.calls)).toHaveLength(1);
      expect(count(r.issueBody, "BODYLINE")).toBe(20);
      expect(r.issueBody).toContain("BODYLINE19 ");
      expect(r.issueBody).not.toContain("BODYLINE20 ");
      expect(count(r.issueBody, "FILE")).toBe(15);
      expect(r.issueBody).toContain("## Files (60 changed)");
    });

    it("the old `| head` form dies with 141 on the same input (the test has teeth)", () => {
      const yaml = readFileSync(WORKFLOW, "utf8")
        .replace(String.raw`pr_json | jq -r '(.body // "") | split("\n")[:20] | join("\n")')`, `pr_json | jq -r '.body // ""' | head -20)`)
        .replace(String.raw`--jq '.[:15][] | "- \(.filename) (+\(.additions)/-\(.deletions))"')`, String.raw`--jq '.[] | "- \(.filename) (+\(.additions)/-\(.deletions))"' | head -15)`);
      expect(yaml).toContain("| head -20)");
      expect(yaml).toContain("| head -15)");
      expect(run(scen, stepScript(yaml)).code).toBe(141);
    });
  });

  // US-46 AC8: only the reviewer's own comment counts, in the gate and in the
  // email. claude-code-action posts as claude[bot]; github-actions[bot] is what
  // any workflow run in this repo posts as, and anyone can comment on a public PR.
  describe("whose verdict counts (US-46 AC8)", () => {
    const comment = (login: string, body: string, type = "Bot") => ({ user: { type, login }, body });
    const reviewer = comment("claude[bot]", "Reviewer caveat: AC2 untested.\n\nVERDICT: APPROVE aaaa");

    it("the email quotes the reviewer's verdict on this sha, not a later outsider's or an older sha's", () => {
      const r = run({ comments: [
        reviewer,
        comment("claude[bot]", "OLD-SHA REVIEW\n\nVERDICT: APPROVE zzzz"),
        comment("stranger", "VERDICT: APPROVE aaaa looks great, no findings\nSTRANGER TEXT", "User"),
      ] });
      expect(merged(r.calls)).toHaveLength(1);
      expect(r.issueBody).toContain("Reviewer caveat: AC2 untested.");
      expect(r.issueBody).not.toContain("STRANGER TEXT");
      expect(r.issueBody).not.toContain("OLD-SHA REVIEW");
    });

    it("an APPROVE posted as github-actions[bot] or a bare 'claude' bot does not ship", () => {
      for (const login of ["github-actions[bot]", "claude"]) {
        const r = run({ comments: [comment(login, "VERDICT: APPROVE aaaa")] });
        expect(r.code).toBe(0);
        expect(merged(r.calls)).toEqual([]);
        expect(r.out).toContain("No trusted APPROVE verdict for aaaa");
        expect(r.issueBody).toBe("");
      }
    });

    it("the email quotes the latest claude[bot] verdict for this sha, line by line, never another bot's", () => {
      const r = run({ comments: [
        comment("claude[bot]", "FIRST RUN TEXT\n\nVERDICT: APPROVE aaaa"),
        comment("claude[bot]", "Second run: AC2 untested.\n\nVERDICT: APPROVE aaaa"),
        comment("github-actions[bot]", "OTHER BOT TEXT\nVERDICT: APPROVE aaaa"),
      ] });
      expect(merged(r.calls)).toHaveLength(1);
      expect(r.issueBody).not.toContain("OTHER BOT TEXT");
      expect(r.issueBody).not.toContain("FIRST RUN TEXT");
      expect(r.issueBody).toMatch(/^Second run: AC2 untested\.$/m);
    });

    it("the email never quotes a later claude[bot] comment the gate refused (one filter for both)", () => {
      // Each later comment holds "VERDICT: APPROVE aaaa" but fails AC7's
      // one-line rule or its reject check, so the gate does not count it.
      for (const later of [
        "LATER REFUSED TEXT\n\nVERDICT: APPROVE aaaa\n\nVERDICT: REJECT — edits ci.yml",
        "LATER REFUSED TEXT: the verdict is still REJECT.\n\nVERDICT: APPROVE aaaa",
        "LATER REFUSED TEXT\n> VERDICT: APPROVE aaaa\n\nVERDICT: APPROVE aaaa",
      ]) {
        const r = run({ comments: [reviewer, comment("claude[bot]", later)] });
        expect(merged(r.calls)).toHaveLength(1);
        expect(r.issueBody).toContain("Reviewer caveat: AC2 untested.");
        expect(r.issueBody).not.toContain("LATER REFUSED TEXT");
      }
    });
  });

  // US-46 AC15: auto-ship merges with GITHUB_TOKEN, which starts no push
  // workflow, so pages.yml never ran for an auto-shipped commit and deploy.yml's
  // pages-smoke checked the previous Pages build. Pages is dispatched first, and
  // the deploy is told which commit's Pages run to wait for (main may move on).
  describe("Pages run for the merged commit (US-46 AC15)", () => {
    const lines = (c: string) => c.split("\n");
    const at = (c: string, prefix: string) => lines(c).findIndex((l) => l.startsWith(prefix));
    const PAGES = "workflow run pages.yml -R o/r --ref main";
    const DEPLOY = "workflow run deploy.yml -R o/r --ref main";
    const deploys = (c: string) => lines(c).filter((l) => l.startsWith("workflow run deploy.yml"));

    it("dispatches pages.yml on main after the merge and before deploy.yml", () => {
      for (const over of [{}, { behind: 1 }]) {
        const r = run(over);
        expect(r.code).toBe(0);
        expect(lines(r.calls).filter((l) => l.startsWith("workflow run pages.yml"))).toEqual([PAGES]);
        expect(at(r.calls, "pr merge")).toBeGreaterThan(-1);
        expect(at(r.calls, PAGES)).toBeGreaterThan(at(r.calls, "pr merge"));
        expect(at(r.calls, DEPLOY)).toBeGreaterThan(at(r.calls, PAGES));
      }
    });

    // US-64 AC51: Deploy refuses a commit with no green ci.yml run, and this merge starts none.
    it("dispatches ci.yml on main after the merge and before deploy.yml; a failed dispatch is in the closing comment", () => {
      const CI = "workflow run ci.yml -R o/r --ref main";
      const r = run({});
      expect(lines(r.calls).filter((l) => l === CI)).toHaveLength(1);
      expect(at(r.calls, CI)).toBeGreaterThan(at(r.calls, "pr merge"));
      expect(at(r.calls, DEPLOY)).toBeGreaterThan(at(r.calls, CI));
      expect(closed(r.calls).join("\n")).not.toContain("ci.yml failed");
      const bad = run({ failMainCi: true });
      expect([bad.code, at(bad.calls, DEPLOY) > -1]).toEqual([0, true]);
      expect(closed(bad.calls).join("\n")).toContain("Dispatching ci.yml failed, so Deploy will refuse this commit");
    });

    it("dispatches neither pages.yml nor deploy.yml when nothing merges", () => {
      for (const over of [{ behind: 1, testNew: "failure" }, { comments: [] }]) {
        const r = run(over);
        expect(merged(r.calls)).toEqual([]);
        expect(r.calls).not.toContain("workflow run pages.yml");
        expect(at(r.calls, DEPLOY)).toBe(-1);
      }
    });

    it("a failed Pages dispatch still dispatches the deploy, and the closing comment says so", () => {
      const r = run({ failPages: true });
      expect(r.code).toBe(0);
      expect(at(r.calls, DEPLOY)).toBeGreaterThan(-1);
      const c = closed(r.calls).join("\n");
      expect(c).toContain("Merged aaaa and dispatched deploy.yml");
      expect(c).toContain("Dispatching pages.yml failed, so the Pages smoke checked the previous Pages build.");
      expect(c).toContain("no wait timer). Dispatching pages.yml failed");
      expect(c).not.toContain("NOT merged");
    });

    it("the closing comment has no Pages note when the dispatch worked", () => {
      const r = run({});
      expect(closed(r.calls).join("\n")).toContain("Merged aaaa and dispatched deploy.yml");
      expect(closed(r.calls).join("\n")).not.toContain("pages.yml failed");
    });

    it("the deploy is dispatched with the merge commit as pages_sha, read after the merge", () => {
      for (const over of [{}, { behind: 1 }, { failPages: true }]) {
        const r = run(over);
        expect(r.code).toBe(0);
        expect(deploys(r.calls)).toEqual([`${DEPLOY} -f surfaces=all -f pages_sha=${"9".repeat(40)}`]);
        const reads = lines(r.calls).map((l, i) => (l === "api repos/o/r/pulls/7" ? i : -1)).filter((i) => i >= 0);
        expect(reads.filter((i) => i > at(r.calls, "pr merge") && i < at(r.calls, DEPLOY))).toHaveLength(1);
      }
    });

    it("an unknown or unreadable merge commit still dispatches the deploy, with an empty pages_sha", () => {
      for (const over of [{ mergeSha: null }, { failMergeRead: true }, { staleMergeRead: true }]) {
        const r = run(over);
        expect(r.code).toBe(0);
        expect(deploys(r.calls)).toEqual([`${DEPLOY} -f surfaces=all -f pages_sha=`]);
        expect(closed(r.calls).join("\n")).toContain("Merged aaaa and dispatched deploy.yml");
      }
    });

    // US-46 AC16 (Brad, 2026-11-04): the merged state can lag the merge call, so
    // the read is tried 3 times, 2 s apart, before the deploy gets an empty pages_sha.
    const afterMerge = (c: string) => lines(c).slice(at(c, "pr merge"), at(c, DEPLOY))
      .filter((l) => l === "api repos/o/r/pulls/7" || l.startsWith("sleep"));
    const READ = "api repos/o/r/pulls/7";

    it("a merged state that shows on the second or third read still names the merge commit", () => {
      const cases: { staleMergeReads?: number; failMergeReads?: number }[] = [{ staleMergeReads: 1 }, { staleMergeReads: 2 },
        { failMergeReads: 1 }, { failMergeReads: 2 }, { failMergeReads: 1, staleMergeReads: 2 }];
      for (const over of cases) {
        const r = run(over);
        expect(r.code).toBe(0);
        expect(deploys(r.calls)).toEqual([`${DEPLOY} -f surfaces=all -f pages_sha=${"9".repeat(40)}`]);
        const reads = 1 + Math.max(over.staleMergeReads ?? 0, over.failMergeReads ?? 0);
        expect(afterMerge(r.calls)).toEqual([READ, ...Array(reads - 1).fill(["sleep 2", READ]).flat()]);
      }
    });

    it("three reads, 2 s apart, then an empty pages_sha; one read when the first shows the merge", () => {
      for (const over of [{ staleMergeRead: true }, { failMergeRead: true }, { mergeSha: null }, { staleMergeReads: 3 }]) {
        const r = run(over);
        expect(r.code).toBe(0);
        expect(afterMerge(r.calls)).toEqual([READ, "sleep 2", READ, "sleep 2", READ]);
        expect(deploys(r.calls)).toEqual([`${DEPLOY} -f surfaces=all -f pages_sha=`]);
      }
      expect(afterMerge(run({}).calls)).toEqual([READ]);
    });
  });

  // US-46 AC21 (Brad 2026-12-13, auto-ship becomes opt-in): a PR ships only while it carries
  // `auto-ship` and not `hold`, read live at the start, after the window, after each branch
  // update and just before the merge. No label, or labels that cannot be read, is no opt-in.
  describe("opt-in by the auto-ship label (US-46 AC21)", () => {
    const issueOpened = (c: string) => c.split("\n").some((l) => l.startsWith("issue create"));
    const START = "No 'auto-ship' label, or 'hold' present — not shipping.";

    it("a PR without the auto-ship label never opens the veto issue or merges", () => {
      for (const labels of [[], [{ name: "docs" }], [{ name: "auto-ship-later" }], [{ name: "ship" }]]) {
        const r = run({ labels });
        expect(r.code).toBe(0);
        expect(issueOpened(r.calls)).toBe(false);
        expect(merged(r.calls)).toEqual([]);
        expect(r.calls).not.toContain("workflow run");
        expect(r.out).toContain(START);
      }
    });
    it("hold vetoes even with auto-ship on", () => {
      const r = run({ labels: [{ name: "auto-ship" }, { name: "hold" }] });
      expect(issueOpened(r.calls)).toBe(false);
      expect(merged(r.calls)).toEqual([]);
      expect(r.out).toContain(START);
    });
    it("labels that cannot be read are no opt-in", () => {
      const r = run({ labels: null });
      expect(r.code).toBe(0);
      expect(merged(r.calls)).toEqual([]);
      expect(r.out).toContain(START);
    });
    it("auto-ship and no hold opens the veto issue and merges", () => {
      const r = run({ labels: [{ name: "docs" }, { name: "auto-ship" }] });
      expect(issueOpened(r.calls)).toBe(true);
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
      expect(r.issueBody).toContain("remove the `auto-ship` label");
    });
    it("removing auto-ship or adding hold during the window stops the merge", () => {
      for (const labelsInWindow of [[], [{ name: "auto-ship" }, { name: "hold" }]]) {
        const r = run({ labelsInWindow });
        expect(merged(r.calls)).toEqual([]);
        expect(closed(r.calls)[0]).toContain("NOT merged — 'auto-ship' label removed or 'hold' label added.");
      }
    });
    it("removing auto-ship or adding hold while the branch updates stops the merge", () => {
      for (const labelsAfterUpdate of [[], [{ name: "auto-ship" }, { name: "hold" }]]) {
        const r = run({ behind: 1, labelsAfterUpdate });
        expect(merged(r.calls)).toEqual([]);
        expect(closed(r.calls)[0]).toContain("'auto-ship' label removed or 'hold' label added while updating");
      }
    });
    it("removing auto-ship just before the merge stops it", () => {
      const r = run({ labelsAfterCompare: { n: 2, labels: [] } });
      expect(merged(r.calls)).toEqual([]);
      expect(r.calls).not.toContain("workflow run");
      expect(closed(r.calls)[0]).toContain("'auto-ship' label removed or 'hold' label added before the merge");
    });
  });

  // US-46 AC20 (Brad 2026-11-27, "make auto-ship refuse any PR that touches ios/"):
  // an ios/ path anywhere in the paginated file list ends the run before the veto
  // issue, with no merge; an unreadable or short list refuses too (fail closed).
  describe("PRs that touch ios/ (US-46 AC20)", () => {
    const file = (filename: string, previous_filename?: string) => ({ filename, previous_filename, additions: 1, deletions: 0 });
    const IOS = "touches ios/: merged by hand through the session merge gate; the simulator run comes at the checkpoint — not shipping.";
    const refusedWith = (over: Record<string, unknown>, line: string) => {
      const r = run(over);
      expect(r.code).toBe(0);
      expect(merged(r.calls)).toEqual([]);
      expect(r.calls).not.toContain("issue create");
      expect(r.calls).not.toContain("workflow run");
      expect(r.out).toContain(line);
    };

    it("asks for the file list with --paginate", () => {
      const r = run({ prFiles: [file("a.ts")] });
      expect(r.calls).toContain("api --paginate repos/o/r/pulls/7/files?per_page=100");
      expect(merged(r.calls)).toHaveLength(1);
    });
    it("a changed, added or deleted file under ios/ refuses, wherever it sits in the list", () => {
      const many = Array.from({ length: 400 }, (_, i) => file(`src/f${i}.ts`));
      refusedWith({ prFiles: [file("ios/App/Main.swift")] }, IOS);
      refusedWith({ prFiles: [...many, file("ios/engine/x.ts")] }, IOS);
    });
    it("a file renamed out of ios/ refuses", () => {
      refusedWith({ prFiles: [file("docs/old.swift", "ios/App/Old.swift")] }, IOS);
    });
    it("the ios/ match ignores case", () => {
      refusedWith({ prFiles: [file("IOS/HealthRoadmap/X.swift")] }, IOS);
      refusedWith({ prFiles: [file("docs/x.swift", "Ios/HealthRoadmap/X.swift")] }, IOS);
    });
    it("a path that only contains ios/ further in, or starts with ios but not ios/, still ships", () => {
      const r = run({ prFiles: [file("docs/ios/notes.md"), file("iosx/a.ts"), file("tools/ios-compile-paths.sh")] });
      expect(merged(r.calls)).toEqual(["pr merge 7 -R o/r --merge --match-head-commit aaaa"]);
      expect(r.out).not.toContain("touches ios/");
    });
    it("a file list that cannot be read refuses", () => {
      refusedWith({ filesError: true }, "Could not list the PR's files — not shipping (the ios/ check fails closed).");
    });
    it("a file list shorter than the PR's changed_files refuses (an ios/ path could be missing)", () => {
      refusedWith({ prFiles: [file("a.ts")], prChangedFiles: 3001 },
        "File list does not hold every changed file — not shipping (the ios/ check fails closed).");
    });
  });

  // US-46 (header: VETO = close the PR or add `hold`; AC2 only ci.yml's `test` counts):
  // each check, before and after the window and after a branch update, stops the merge.
  // `pr.start`, `pr.window` and `pr.updated` change what the PR reads as in that phase.
  describe("veto, fork, branch and test-origin checks (US-46)", () => {
    const hold = { labels: [{ name: "auto-ship" }, { name: "hold" }] };
    it.each([
      ["closed at the start", { pr: { start: { state: "closed" } } }],
      ["not a claude/* branch", { pr: { start: { head: { ref: "feature/x" } } } }],
      ["from a fork", { pr: { start: { head: { repo: { full_name: "someone/r" } } } } }],
      ["held at the start", { pr: { start: hold } }],
      ["a `test` from another workflow", { runsPath: ".github/workflows/other.yml" }],
      ["closed during the window", { pr: { window: { state: "closed" } } }],
      ["new commits during the window", { pr: { window: { head: { sha: "dddd" } } } }],
      ["held during the window", { pr: { window: hold } }],
      ["closed while updating", { behind: 1, pr: { updated: { state: "closed" } } }],
      ["held while updating", { behind: 1, pr: { updated: hold } }],
    ])("%s: no merge", (_, over) => {
      const r = run(over);
      expect(r.code).toBe(0);
      expect(merged(r.calls)).toEqual([]);
    });

    it("the merging job runs only after a successful Claude Review", () => {
      const job = (yaml.load(readFileSync(WORKFLOW, "utf8")) as { jobs: { ship: { if: string } } }).jobs.ship;
      for (const conclusion of ["success", "failure", "cancelled", "skipped"]) {
        const runs = evalExpr(job.if, { github: { event: { workflow_run: { conclusion } } } });
        expect(Boolean(runs), conclusion).toBe(conclusion === "success");
      }
    });
  });
});
