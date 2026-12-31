#!/bin/sh
# Merge a PR only when every gate holds, all checked in this one run (US-64 AC32, Brad 2026-11-12: four sessions
# each wrote their own scratch "gated merge" script; one drifting is how a bad merge happens).
#   sh tools/merge-gated.sh <pr> <full 40-hex sha> [--commit-checks]
# In order, refusing at the first that fails:
#   1. the sha is 40 hex (exit 3)
#   2. the PR is open (5) and its head is that sha (6)
#   3. gate files: a PR that changes tools/merge-gated.sh, tools/generated-files.json, tools/ios-compile-paths.sh
#      or .github/workflows/ci.yml must not be judged by the copy it changed. This script then fetches main
#      (explicit refspec), writes main's tools/merge-gated.sh, plus generated-files.json and ios-compile-paths.sh
#      when main has them, to a temp dir and runs that copy
#      with the same arguments and MERGE_GATED_FROM_MAIN=1, exiting with its code. A failed fetch, or no or an
#      empty copy on main, refuses (16): the owner merges that PR by hand. A copy run with the
#      marker skips this step. The marker guards against accidents, not against someone who sets it on purpose:
#      review of the diff is the real control. A PR that changes ci.yml also gets one stderr note: its own CI
#      result came from the PR's workflow, so the reviewer must have read that diff (a note, not a refusal:
#      workflow PRs are legitimate and Brad-reviewed). Gate files are looked for twice: first in gh's file list,
#      then in git's path list, which step 6 reuses (T-13: fetch main and the PR head, merge base, `git diff
#      --name-only --no-renames`; a failure refuses 4). Git's list splits a rename, so a gate file renamed away
#      shows under its old path, and it has no page limit. Each path matches only as a whole line. gh's list is
#      the REST files endpoint read in full, 100 a page (2026-11-23: `gh pr view` stopped at 100 and refused a
#      121-file PR), each rename with its previous path too; GitHub caps it at 3000. When its length still
#      differs from the PR's changedFiles, the script refuses (17).
#   4. CI's own workflow: the newest ci.yml run on the sha (by createdAt) exists (11), is completed (14) and ended
#      success (15). So a job named `test` from another workflow cannot stand in for CI, and a draft PR's run
#      (every job skipped, the run's conclusion `skipped`) never passes.
#   5. default mode only: the PR's statusCheckRollup is non-empty (7), every entry finished (8), each SUCCESS or
#      SKIPPED (9), and a check named exactly `test` is SUCCESS (10). Every entry counts, even two of one name:
#      any red one refuses, whichever is newer (re-run the job to replace it). --commit-checks skips this step:
#      it is for CI started by workflow_dispatch, whose runs do not reach the PR's rollup; step 4 is its gate.
#      Advisory checks are the exception: an entry named exactly `ios-compile` (iOS compile workflow; Brad
#      2026-11-13: it warns, it does not block) never refuses. Pending or not green, it gets one stderr note. The
#      list is a literal in the jq filter below, so nothing at call time can widen it. Unless the PR changes what
#      that job builds (US-64 AC43, 2026-11-27: a PR changing a Swift test merged while it still ran): when a path
#      in git's list (step 3) passes tools/ios-compile-paths.sh, the one rule, ios-compile counts like any check,
#      and its absence refuses (8) too, naming why it may not have started and the remedy. With --commit-checks
#      the newest ios-compile.yml run on the sha stands in: none or unfinished refuses 8, not success 9. That rule
#      is a gate file: main's copy judges a PR that changes it. A PR that changes .github/workflows/ios-compile.yml
#      refuses (19) in both modes, with a note: its ios-compile result came from its own workflow, so the owner
#      reviews that diff and merges by hand.
#      An entry named exactly `android-compile` is always advisory (US-64 AC55, Brad 2027-01-01).
#   6. generated files (US-64 AC34; PR 954 went green against an older main, then main went red). Pure git: it runs
#      nothing but gh, git, jq and perl, never a command from the manifest or the PR (a row's `script` is only a
#      pathspec). Step 3 fetched main (explicit refspec, so origin/main is fresh in a narrow-refspec clone) and the PR
#      head, took their merge base, and listed the PR's paths with `git diff --name-only --no-renames`, so a rename
#      shows its old path too (gh lists only the new one): every PR fetches, as moving an input away hides from gh.
#      For each row of tools/generated-files.json (the copy beside this script; main's when the PR changes it,
#      step 3) whose output or an input matches a PR path (globs: * matches any run of characters, slash included,
#      as in a git pathspec), it refuses (9) when `git log <merge-base>..origin/main -- <output> <script>` lists a
#      commit. Main side narrowed to output and script: main's CI keeps main fresh, so an input change on main
#      that alters the output also changed the output there; one that leaves the output alone cannot make the
#      merged output stale. Residual: a main input change that matters only beside the PR's input change; main's
#      CI catches it right after the merge. The refusal says to merge main first and let CI run, naming the
#      generator. CI's freshness tests do the real check. A failed fetch or diff, or no merge base, refuses (4):
#      every PR fetches, so a failed fetch refuses every merge. Main is always refs/remotes/origin/main (a local
#      branch named origin/main cannot shadow it) and paths come out unquoted (NUL-delimited, core.quotepath=false;
#      a control character in a path becomes \001, which sends the PR to main's copy). A matched row
#      whose output, script or generator is not a non-empty one-line string refuses (4).
#      Staleness (AC35, a note, never a refusal): when main has commits past the merge base, one stderr line says
#      how many; a failed rev-list gives no note. The merge base is the CI base: what a --commit-checks run
#      tested, and no newer than the main a pull_request run merged in, so the count may overstate, never understate.
#   7. stop the line (US-64 AC35): ci.yml runs on main (any status; any event but pull_request, which a fork's
#      branch named main could add), read as the newest 20 of all plus the newest 20 of each of push, schedule and
#      workflow_dispatch, so 20 newer fork runs cannot crowd main's own out (T-14). The judged run is the newest
#      completed one that was not cancelled (a cancel cannot hide an older red run). A re-run (attempt 2 or later)
#      not yet completed and created at or after the judged run is red (18): GitHub keeps a re-run's createdAt, so
#      a re-run of an older run can sit under a newer first attempt (T-14). Otherwise the judged run must not have
#      ended failure, timed_out or startup_failure (18, naming the run's URL and conclusion: main must be fixed
#      first). success and skipped (tested nothing) pass. A PR labelled exactly fix-main (only the PR that fixes
#      main) passes a red main with one stderr note, and just before the merge one PR comment of fixed text holding
#      only the run's numeric id and whether it was red or re-running; a failed post is a stderr note, not a
#      refusal. No completed, not cancelled run refuses (4), even beside a re-run still going.
#   8. no Deploy run is unfinished (12). First one snapshot of the newest 100 runs, unfiltered: one call is atomic
#      for the runs it lists, so no status change hides a run among them. Then, for an unfinished run older than
#      that, one call per status in the order requested, waiting, pending, queued, in_progress, all twice: forward
#      progress cannot dodge that order, and the second pass catches a run that went in_progress -> waiting (an
#      environment review) and back. Unguarded: a run older than 100 newer runs that also flips status in step
#      with both passes. --match-head-commit and Deploy's own concurrency group are the backstop.
#   9. then `gh pr merge <pr> --merge --match-head-commit <sha>`, nothing else; its failure exits 13.
# A gh error, timeout or an answer it cannot parse refuses with exit 4; usage errors exit 2. Every gh call,
# the merge too, and the git fetch get MERGE_GATED_GH_TIMEOUT seconds (default 60; zero or not a number is 60). The
# paginated file listing is one gh call, so one budget covers all its pages; a timeout there refuses (4), fail
# closed. A merge that times out exits 13 with its outcome unknown: check the PR.
# Ghost runs (GitHub queues a run that never gets jobs): one newer than the real CI run refuses (14) and is named
# so it can be cancelled (`gh run cancel <id>`); an older one is ignored. It adds nothing to the rollup. A ghost
# Deploy run blocks (12) the same way, by id.
# The repo comes from the checkout's origin (gh infers it). Tests: tools/merge-gated.test.ts (a stub gh).
set -u
die() { echo "merge-gated: refused: $1" >&2; exit "$2"; }
T=${MERGE_GATED_GH_TIMEOUT:-60}
case "$T" in *[!0-9]*|'') T=60 ;; esac
[ "$T" -gt 0 ] || T=60
# gh is Go, which ignores SIGALRM, so `alarm; exec gh` cannot stop it. Perl forks the command into its own process
# group (stdin /dev/null: a gate never prompts), waits, and on the alarm SIGKILLs the group and exits 124. INT,
# TERM and HUP kill the group too, so nothing it starts outlives the script.
bounded() {
  perl -e 'my $t = shift; my $pid = fork; defined $pid or exit 125;
    if (!$pid) { setpgrp(0, 0); open STDIN, "<", "/dev/null"; exec @ARGV or exit 127 }
    my $end = sub { kill "KILL", -$pid, $pid; exit $_[0] };
    $SIG{ALRM} = sub { $end->(124) }; $SIG{$_} = sub { $end->(130) } for qw(INT TERM HUP);
    alarm $t; waitpid $pid, 0; alarm 0;
    exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$T" "$@"
}
gh() { bounded gh "$@"; }

args="$*"
pr=${1:-}; sha=${2:-}; mode=${3:-rollup}
case "$pr" in ''|*[!0-9]*) die "usage: sh tools/merge-gated.sh <pr> <full sha> [--commit-checks]" 2 ;; esac
case "$mode" in rollup|--commit-checks) ;; *) die "usage: sh tools/merge-gated.sh <pr> <full sha> [--commit-checks]" 2 ;; esac
[ $# -le 3 ] || die "usage: sh tools/merge-gated.sh <pr> <full sha> [--commit-checks]" 2
printf '%s' "$sha" | grep -Eq '^[0-9a-f]{40}$' || die "'$sha' is not a full 40-hex sha (lowercase)" 3

head=$(gh pr view "$pr" --json state,headRefOid --jq '"\(.state) \(.headRefOid)"') || die "gh pr view $pr failed" 4
case "$head" in
  OPEN" $sha") ;;
  OPEN" "[0-9a-f]*) printf '%s' "${head#OPEN }" | grep -Eq '^[0-9a-f]{40}$' || die "unparsable PR answer: $head" 4
    die "PR $pr head is ${head#OPEN }, not $sha (pushed since the review?)" 6 ;;
  [A-Z]*" "[0-9a-f]*) die "PR $pr is ${head%% *}, not OPEN" 5 ;;
  *) die "unparsable PR answer: $head" 4 ;;
esac

changed=$(gh pr view "$pr" --json changedFiles --jq .changedFiles) || die "gh pr view $pr --json changedFiles failed" 4
case "$changed" in ''|*[!0-9]*) die "unparsable files answer" 4 ;; esac
# One line a file: its path, then its previous path when renamed (@tsv escapes tabs and newlines in a name).
files=$(gh api --paginate "repos/{owner}/{repo}/pulls/$pr/files?per_page=100" --jq '.[] | [.filename, (.previous_filename // "")] | @tsv') \
  || die "gh api pulls/$pr/files failed" 4
listed=0 names= gatefile=false ciyml=false iosyml=false
[ -z "$files" ] || while IFS='	' read -r new old; do listed=$((listed + 1)) names="$names
$new
$old"; done <<EOF
$files
EOF
# Sets gatefile, ciyml and iosyml from a newline-separated path list. Whole lines only: a near name (a trailing space,
# another folder, a suffix) never matches. Case is ignored (perl lc), failing closed: `Tools/Merge-Gated.sh`
# counts as the gate file, since a case-insensitive disk collides the two. A path holding a non-ASCII byte is
# judged by main's copy (gatefile=true); a failed check refuses 4.
scan() {
  printf '%s' "$1" | LC_ALL=C perl -ne 'exit 1 if /[^\x0a\x20-\x7e]/'
  case $? in 0) ;; 1) gatefile=true ;; *) die "cannot check PR $pr's paths for non-ASCII bytes" 4 ;; esac
  lower=$(printf '%s' "$1" | perl -pe '$_ = lc') || die "cannot lower-case PR $pr's paths" 4
  set -- "$lower"
  case "
$1
" in *"
tools/merge-gated.sh
"*|*"
tools/generated-files.json
"*|*"
tools/ios-compile-paths.sh
"*) gatefile=true ;; esac
  case "
$1
" in *"
.github/workflows/ci.yml
"*) ciyml=true ;; esac
  case "
$1
" in *"
.github/workflows/ios-compile.yml
"*) iosyml=true ;; esac
}
scan "$names"
# Runs main's copy and exits with its code when a gate file changed; returns otherwise, or in main's copy itself.
to_main() {
  [ "${MERGE_GATED_FROM_MAIN:-}" != 1 ] && { [ "$gatefile" = true ] || [ "$ciyml" = true ]; } || return 0
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/merge-gated.XXXXXX") || die "cannot make a temp dir" 16
  trap 'rm -rf "$tmp"' EXIT
  bounded git fetch -q origin +refs/heads/main:refs/remotes/origin/main >&2 || die "PR $pr changes a gate file and the fetch of main failed, so main's copy cannot judge it: the owner merges this PR by hand" 16
  git show refs/remotes/origin/main:tools/merge-gated.sh > "$tmp/merge-gated.sh" 2>/dev/null && [ -s "$tmp/merge-gated.sh" ] \
    || die "PR $pr changes a gate file and main has no copy of the gate yet: the owner merges this PR by hand" 16
  for f in generated-files.json ios-compile-paths.sh; do
    git show "refs/remotes/origin/main:tools/$f" > "$tmp/$f" 2>/dev/null || rm -f "$tmp/$f"
  done
  echo "merge-gated: PR $pr changes a gate file; main's copy judges it" >&2
  MERGE_GATED_FROM_MAIN=1 sh "$tmp/merge-gated.sh" $args; exit $?
}
to_main
# Git's path list, which step 6 reuses (T-13): renames split, and no page limit.
bounded git fetch -q origin +refs/heads/main:refs/remotes/origin/main "refs/pull/$pr/head" >&2 && git cat-file -e "$sha^{commit}" \
  || die "cannot fetch main and PR $pr's head $sha" 4
base=$(git merge-base refs/remotes/origin/main "$sha") || die "PR $pr's head $sha has no merge base with main" 4
behind=$(git rev-list --count "$base..refs/remotes/origin/main") || behind=0
# NUL-delimited (-z): git quotes a path holding `"`, `\` or a control character even with core.quotepath=false, and a
# quoted path would match no rule. A control character in a path (a newline too) becomes \001, which scan sends
# to main's copy and ios_compile_paths reads as required (AC43): such a path is never judged as plain text.
paths=$(perl -e 'open(my $g, "-|", @ARGV) or exit 4; local $/ = "\0";
  while (<$g>) { chomp; s/[\x00-\x1f\x7f]/\x01/g; print "$_\n" } close($g) or exit 4' \
  git -c core.quotepath=false diff -z --name-only --no-renames --no-relative "$base" "$sha") || die "git diff on PR $pr failed" 4
scan "$paths"
to_main
[ "$ciyml" = true ] && echo "merge-gated: note: PR $pr changes .github/workflows/ci.yml, so its own CI result came from the PR's workflow; the reviewer must have read that diff" >&2
# AC43: ios-compile cannot vouch for a PR that changes its own workflow; workflow files are the owner's.
[ "$iosyml" = true ] && { echo "merge-gated: note: PR $pr changes .github/workflows/ios-compile.yml, so its ios-compile result came from the PR's own workflow" >&2
  die "PR $pr changes the ios-compile workflow, which judged itself: the owner reviews that diff and merges this PR by hand" 19; }
[ "$changed" = "$listed" ] || die "PR $pr changes $changed files and gh lists $listed; cannot check them for gate files" 17
# The folder holding this script, its manifest and its iOS path rule. $0 has no slash when run as
# `sh merge-gated.sh` inside tools/ (T-12).
case "$0" in */*) here=${0%/*} ;; *) here=. ;; esac

# Each filter prints one line: "ok", or "<code> <reason>". Check names are outside text: they go only into the
# reason, never into the decision.
verdict=$(gh run list --workflow ci.yml --commit "$sha" --json databaseId,status,conclusion,createdAt --jq '
  if length == 0 then "11 no CI (ci.yml) run on this sha"
  else (sort_by(.createdAt, .databaseId) | last) as $r
  | if $r.status != "completed" then "14 the newest CI run \($r.databaseId) is \($r.status)"
    elif $r.conclusion != "success" then "15 the newest CI run \($r.databaseId) ended \($r.conclusion)"
    else "ok" end end') || die "gh run list --workflow ci.yml failed" 4
case "$verdict" in
  ok) ;;
  11" "*|14" "*|15" "*) die "${verdict#* }" "${verdict%% *}" ;;
  *) die "unparsable CI runs answer" 4 ;;
esac

# AC43: does the PR change what ios-compile builds? $iosreq is this script's own true/false, spliced into jq below.
[ -r "$here/ios-compile-paths.sh" ] || die "cannot read $here/ios-compile-paths.sh" 4
. "$here/ios-compile-paths.sh"
printf '%s\n' "$paths" | ios_compile_paths
case $? in
  0) iosreq=true; echo "merge-gated: note: PR $pr changes iOS build files, so ios-compile is required" >&2 ;;
  1) iosreq=false ;;
  *) die "cannot check PR $pr's paths against $here/ios-compile-paths.sh" 4 ;;
esac
nostart="its workflow may not have started (GitHub's path filter is case-sensitive and reads only a diff's first 300 files): re-run it, or dispatch it (gh workflow run ios-compile.yml --ref <the PR's branch>) and merge with --commit-checks, which reads it by sha"

if [ "$mode" = rollup ]; then
  # Line 1 is the verdict, from the non-advisory entries only. Any later lines name an advisory check (the literal
  # list below, exact names) that is pending or not green; they go to stderr and never refuse.
  # $iosreq (AC43) takes ios-compile off the list. android-compile is always on it (AC55).
  verdict=$(gh pr view "$pr" --json statusCheckRollup --jq '[.statusCheckRollup[]
      | {n: (.name // .context | if type == "string" then gsub("[\n\r]"; " ") else . end), s: (if .__typename == "StatusContext" then (if .state == "PENDING" or .state == "EXPECTED" then "PENDING" else "COMPLETED" end) else .status end),
         c: (if .__typename == "StatusContext" then .state else .conclusion end)}] as $all
    | '"$iosreq"' as $req | ((if $req then [] else ["ios-compile"] end) + ["android-compile"]) as $adv
    | [$all[] | select(.n | IN($adv[]) | not)] as $a
    | (if ($a | length) == 0 then "7 the PR has no checks"
      elif any($a[]; .s != "COMPLETED") then "8 still running: \([$a[] | select(.s != "COMPLETED") | .n] | join(", "))"
      elif $req and all($a[]; .n != "ios-compile") then "8 required check ios-compile has not reported"
      elif any($a[]; .c != "SUCCESS" and .c != "SKIPPED") then "9 not green: \([$a[] | select(.c != "SUCCESS" and .c != "SKIPPED") | "\(.n)=\(.c)"] | join(", "))"
      elif any($a[]; .n == "test" and .c == "SUCCESS") then "ok"
      else "10 no check named test succeeded" end),
      ($all[] | select(.n | IN($adv[])) | select(.s != "COMPLETED" or (.c != "SUCCESS" and .c != "SKIPPED"))
        | "advisory check \(.n) is \(if .s != "COMPLETED" then .s else .c end); not blocking")') \
    || die "gh pr view $pr --json statusCheckRollup failed" 4
  printf '%s\n' "$verdict" | sed -n '2,$s/^/merge-gated: note: /p' >&2
  verdict=$(printf '%s\n' "$verdict" | sed -n '1p')
  case "$verdict" in
    ok) ;;
    "8 required check ios-compile has not reported") die "${verdict#* }; $nostart" 8 ;;
    7" "*|8" "*|9" "*|10" "*) die "${verdict#* }" "${verdict%% *}" ;;
    *) die "unparsable checks answer" 4 ;;
  esac
elif [ "$iosreq" = true ]; then
  # --commit-checks skips the rollup, so a required ios-compile is read as its workflow's newest run on the sha.
  verdict=$(gh run list --workflow ios-compile.yml --commit "$sha" --json databaseId,status,conclusion,createdAt --jq '
    if length == 0 then "8 no ios-compile run on this sha"
    else (sort_by(.createdAt, .databaseId) | last) as $r
    | if $r.status != "completed" then "8 the newest ios-compile run \($r.databaseId) is \($r.status)"
      elif $r.conclusion != "success" then "9 the newest ios-compile run \($r.databaseId) ended \($r.conclusion)"
      else "ok" end end') || die "gh run list --workflow ios-compile.yml failed" 4
  case "$verdict" in
    ok) ;;
    "8 no ios-compile run on this sha") die "${verdict#* }; $nostart" 8 ;;
    8" "*|9" "*) die "${verdict#* }" "${verdict%% *}" ;;
    *) die "unparsable ios-compile runs answer" 4 ;;
  esac
fi

case "$behind" in 0) ;; 1) w=commit ;; *) w=commits ;; esac
[ "$behind" = 0 ] || echo "merge-gated: note: main has moved $behind $w since this PR's merge base; CI may have tested an older main" >&2
# The rows whose output or an input matches a PR path, one index a line. A glob becomes an anchored regex:
# * any run of characters (slash too, as in a git pathspec), ? one character, everything else literal.
# The manifest sits beside this script.
manifest=$here/generated-files.json
hits=$(jq -r --arg p "$paths" 'def re: "^" + gsub("(?<c>[.+^$(){}|\\[\\]\\\\])"; "\\\(.c)") + "$" | gsub("\\*"; ".*") | gsub("\\?"; ".");
  ($p | split("\n")) as $p | .rows | to_entries[]
  | select(any(.value.output, .value.inputs[]; re as $r | any($p[]; test($r)))) | .key' "$manifest") \
  || die "cannot read $manifest" 4
for i in $hits; do
  row=$(jq -r --argjson i "$i" '.rows[$i] | [.output, .script, .generator]
    | if all(if type == "string" then length > 0 and (contains("\n") | not) else false end) then .[]
      else error("row \($i) needs a non-empty one-line output, script and generator") end' "$manifest") \
    || die "cannot read $manifest" 4
  # One field a line (each non-empty, so none is dropped), unglobbed: output and script go to git as pathspecs.
  set -f; IFS='
'; set -- $row; unset IFS; set +f
  # :(top): the manifest's paths are from the repo root, whatever folder the script runs in (T-12).
  moved=$(git log -1 --format=%H "$base..refs/remotes/origin/main" -- ":(top)$1" ":(top)$2") || die "git log on $1 failed" 4
  [ -z "$moved" ] || die "$1: main has changed it or its generator script ($2) since this PR's base; merge main first, then let CI run (its generator: \`$3\`)" 9
done

# Stop the line: one line, "ok", "none", or "red|re-running <run id> <run url> <what happened>". The four lists are
# read one after another and judged together, duplicates kept: a run that moved on between reads is judged in
# both states, so a re-run seen still going stays red.
mainruns=
for ev in '' push schedule workflow_dispatch; do
  page=$(gh run list --workflow ci.yml --branch main ${ev:+--event "$ev"} --limit 20 --json databaseId,status,conclusion,event,createdAt,attempt,url --jq tojson) \
    || die "gh run list --workflow ci.yml --branch main failed" 4
  mainruns="$mainruns$page
"
done
red=$(printf '%s' "$mainruns" | jq -rs 'add | [.[] | select(.event != "pull_request")] | sort_by(.createdAt, .databaseId)
  | ([.[] | select(.status == "completed" and .conclusion != "cancelled")] | last) as $j
  | if $j == null then "none"
  else ([.[] | select(.status != "completed" and (.attempt // 1) >= 2 and (.createdAt == null or .createdAt >= $j.createdAt))] | last) as $re
  | if $re != null then "re-running \($re.databaseId) \($re.url // $re.databaseId) is a re-run (attempt \($re.attempt)), still \($re.status)"
    elif IN($j.conclusion; "failure", "timed_out", "startup_failure") then "red \($j.databaseId) \($j.url // $j.databaseId) ended \($j.conclusion)"
    else "ok" end end') || die "unparsable main CI runs answer" 4
fixrun=
case "$red" in
  ok) ;;
  "red "*|"re-running "*) state=${red%% *}; red=${red#* }; run=${red%% *}; red=${red#* }
    case "$run" in ''|*[!0-9]*) die "unparsable main CI runs answer" 4 ;; esac
    fix=$(gh pr view "$pr" --json labels --jq 'any(.labels[]; .name == "fix-main")') || die "gh pr view $pr --json labels failed" 4
    case "$fix" in
      true) fixrun="$state (run $run)"; echo "merge-gated: note: main is red (its CI run $red); PR $pr carries fix-main, so it may merge" >&2 ;;
      false) die "main is red: its CI run $red; main must be fixed first" 18 ;;
      *) die "unparsable labels answer" 4 ;;
    esac ;;
  none) die "no completed, not cancelled CI (ci.yml) run on main among the runs read" 4 ;;
  *) die "unparsable main CI runs answer" 4 ;;
esac

# Refuses (12) if the runs `gh run list --workflow deploy.yml "$@"` lists hold one that is not completed.
no_deploy() {
  deploys=$(gh run list --workflow deploy.yml "$@" --json databaseId,status \
    --jq '[.[] | select(.status != "completed")] | "n=\(length)", (.[] | "\(.databaseId) \(.status)")') \
    || die "gh run list --workflow deploy.yml failed" 4
  case "$deploys" in
    n=0) ;;
    n=[0-9]*) die "a Deploy run is not finished (run status: $(printf '%s\n' "$deploys" | sed 1d | paste -sd ',' -))" 12 ;;
    *) die "unparsable Deploy runs answer" 4 ;;
  esac
}
no_deploy --limit 100
for s in requested waiting pending queued in_progress requested waiting pending queued in_progress; do
  no_deploy --status "$s" --limit 5
done

[ -z "$fixrun" ] || gh pr comment "$pr" --body "merge-gated: main's CI was $fixrun when this PR passed the gate; it carries fix-main, so it was let through." >/dev/null \
  || echo "merge-gated: note: the fix-main comment on PR $pr failed to post; merging anyway" >&2
gh pr merge "$pr" --merge --match-head-commit "$sha"; rc=$?
[ "$rc" = 0 ] && exit 0
[ "$rc" = 124 ] && die "gh pr merge $pr timed out after ${T}s; the merge's outcome is unknown: check the PR (gh pr view $pr --json state)" 13
die "gh pr merge $pr failed (exit $rc)" 13
