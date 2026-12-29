#!/bin/sh
# Builds the engine and runs the iOS tests once per pinned time zone (US-25 AC1).
# The zone is fixed at process launch because JavaScriptCore reads it once.
# A skipped parity test fails the run: a skip would mean the zone pin was lost.
# Each zone's run takes the shared simulator's lock (sim-run.sh, US-71 AC7).
# A failed zone does not stop the other: both run, and the script fails if either did.
# A failed zone outranks a later zone's 75 or 76: the script then reports the failure and exits 1.
#   ios/scripts/test.sh
set -eu
# Split the zone list without expanding wildcards into filenames.
set -f
set -- ${HR_TEST_ZONES:-UTC Pacific/Auckland}
set +f
[ "$#" -gt 0 ] || { echo "HR_TEST_ZONES needs UTC or Pacific/Auckland" >&2; exit 2; }
for ZONE do
  case "$ZONE" in
    UTC|Pacific/Auckland) ;;
    *) echo "Invalid HR_TEST_ZONES entry '$ZONE': expected UTC or Pacific/Auckland" >&2; exit 2 ;;
  esac
done
cd "$(dirname "$0")/.."
node scripts/build-engine.mjs
# DerivedData outside the repo, one folder per checkout and sim-run slot ({slot}, below): a repo in an
# iCloud-synced ~/Documents gets Finder xattrs on its build products, and codesign refuses them, and two
# runs in one checkout on the two slots must not share one.
DERIVED="${HR_DERIVED_DATA:-${TMPDIR:-/tmp}/HealthRoadmap-$(pwd | shasum | cut -c1-8)}"
mkdir -p build
# Each run reads only its own log and status. Two runs in one checkout once shared build/test-output.txt,
# and a failed run passed on the other's "TEST SUCCEEDED" (US-71 AC13). The shared name keeps a copy.
RUN=$(mktemp -d build/run.XXXXXX)
LOG="$RUN/test-output.txt"
STATUS="$RUN/sim-run-status"
trap 'rm -rf "$RUN"; scripts/clean-test-clones.sh' EXIT
FAILED=""
LOGS=""
report_failed() { [ -z "$FAILED" ] || { echo "iOS tests FAILED in:$FAILED (logs:$LOGS)"; exit 1; }; }
# A zone passes only on its run's "TEST SUCCEEDED" with no failure signal: a nonzero exit, "TEST FAILED",
# a failed assertion ("error: -["), or failures in any bundle's Executed line (US-71 AC13). No retries
# are set (no shared scheme or test plan; sim-run adds none), so a test that failed, then passed, fails.
zone_failed() {
  [ -z "$(cat "$STATUS" 2>/dev/null)" ] || return 0
  grep -qE '\*\* TEST FAILED \*\*|error: -\[|Executed .* [1-9][0-9]* failures? \(' "$LOG" && return 0
  ! grep -q '\*\* TEST SUCCEEDED \*\*' "$LOG"
}
for ZONE do
  echo "== tests in $ZONE"
  # A failed zone's log is copied here, since the next zone's run overwrites build/test-output.txt.
  ZLOG="build/test-output-$(echo "$ZONE" | tr / -).txt"
  rm -f "$STATUS" "$ZLOG"
  # sim-run adds the shared device, -parallel-testing-enabled NO and a time limit. Its exit code is
  # kept in $STATUS: the pipe drops it. 75 means it refused or gave up waiting, so no test ran (US-71
  # AC7, AC8); 76 means another simulator booted during the run and it stopped (AC7).
  { TEST_RUNNER_TZ="$ZONE" scripts/sim-run.sh -- xcodebuild test \
    -project HealthRoadmap.xcodeproj -scheme HealthRoadmap \
    -skip-testing:HealthRoadmapUITests \
    -derivedDataPath "$DERIVED-{slot}" 2>&1 || echo $? > "$STATUS"; } | tee "$LOG" | grep -E "Test case|error:|TEST (SUCCEEDED|FAILED)|sim-run:" || true
  # The last "Executed N tests" line is xcodebuild's total for the zone; the filter above drops it (lead S60).
  grep "Executed " "$LOG" | tail -n 1
  cp "$LOG" build/test-output.txt
  case "$(cat "$STATUS" 2>/dev/null)" in
    75) echo "NOT RUN in $ZONE: sim-run refused or gave up; see its line above (not a test failure)"; report_failed; exit 75;;
    76) echo "STOPPED in $ZONE: another simulator booted during the run; see sim-run's line above (not a test failure)"; report_failed; exit 76;;
  esac
  if zone_failed; then
    cp "$LOG" "$ZLOG"; echo "FAILED in $ZONE (log: ios/$ZLOG)"; FAILED="$FAILED $ZONE"; LOGS="$LOGS ios/$ZLOG"
  elif grep -q "testEveryFixtureMatchesTheSourceInThisZone().*skipped" "$LOG"; then
    cp "$LOG" "$ZLOG"
    echo "FAILED: the parity test skipped in $ZONE, so the zone pin did not reach it (log: ios/$ZLOG)"; FAILED="$FAILED $ZONE"; LOGS="$LOGS ios/$ZLOG"
  else
    echo "passed in $ZONE"
  fi
done
report_failed
echo "All iOS tests passed in $(printf '%s' "$*" | sed 's/ / and /g')."
