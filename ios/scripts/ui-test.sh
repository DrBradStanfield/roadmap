#!/bin/sh
# Runs the UI tests (HealthRoadmapUITests, US-54) on the simulator, one test at a time,
# each on a fresh install: every test starts from the welcome screen, and a test that
# finishes onboarding would leave the next one past it. The unit tests are test.sh.
# Runs on the shared simulator under its lock (sim-run.sh, US-71 AC7) and uninstalls the app there.
# Builds the engine first, before the lock, as test.sh does: the app has none in a fresh checkout.
# Names run only those tests, each through the same fresh install (US-71 AC15); an unknown name
# exits 64 before anything builds. A name is Class/test or test, with or without HealthRoadmapUITests/.
#   ios/scripts/ui-test.sh                                    (every UI test)
#   ios/scripts/ui-test.sh OnboardingUITests/testX testY      (only these)
set -eu
cd "$(dirname "$0")/.."
# Every UI test as Class/test, in file order; the class is its file's name.
ALL=$(grep -H -o -E 'func test[A-Za-z0-9_]+\(' HealthRoadmapUITests/*.swift |
  sed -E 's#^HealthRoadmapUITests/([^/]+)\.swift:func (test[A-Za-z0-9_]+)\(#\1/\2#')
TESTS=$ALL
if [ $# -gt 0 ]; then
  TESTS=""
  for ARG in "$@"; do
    NAME=${ARG#HealthRoadmapUITests/}
    PICK=$(printf '%s\n' "$ALL" | awk -F/ -v n="$NAME" '$0 == n || $2 == n')
    [ -n "$PICK" ] || { echo "ui-test.sh: no UI test named $ARG" >&2; exit 64; }
    TESTS="$TESTS $PICK"
  done
fi
if [ "${HR_SIM_INNER:-}" != "$$" ]; then
  node scripts/build-engine.mjs
  exec scripts/sim-run.sh -- scripts/ui-test.sh "$@"
fi
# One DerivedData per sim-run slot: two runs in one checkout must not share it.
DERIVED="${HR_DERIVED_DATA:-${TMPDIR:-/tmp}/HealthRoadmap-$(pwd | shasum | cut -c1-8)}-${SIM_SLOT:-1}"
ID=$SIM_UDID
xcodebuild build-for-testing -project HealthRoadmap.xcodeproj -scheme HealthRoadmap \
  -destination "id=$ID" -derivedDataPath "$DERIVED" -quiet
OUTPUT=$(mktemp)
trap 'rm -f "$OUTPUT"; scripts/clean-test-clones.sh' EXIT
FAILED=0
run_test() {
  xcrun simctl bootstatus "$ID" -b >/dev/null
  xcrun simctl uninstall "$ID" com.drstanfield.healthroadmap 2>/dev/null || true
  # Each test starts at the welcome screen: clear the skip settings app-store-shots.sh writes
  # (outside the app, they survive the uninstall) on the shared device.
  xcrun simctl spawn "$ID" defaults delete com.drstanfield.healthroadmap 2>/dev/null || true
  # A test may answer Apple's Health sheet for good; clear it so the next test sees the sheet (US-56 AC5c).
  xcrun simctl privacy "$ID" reset health com.drstanfield.healthroadmap 2>/dev/null || true
  xcodebuild test-without-building -project HealthRoadmap.xcodeproj -scheme HealthRoadmap \
      -destination "id=$ID" -derivedDataPath "$DERIVED" -parallel-testing-enabled NO \
      -maximum-concurrent-test-simulator-destinations 1 \
      -only-testing:"HealthRoadmapUITests/$CLASS/$TEST" > "$OUTPUT" 2>&1 || true
}
# XCTest sometimes finds no process ID at launch, cause not established. A repeat on one test needs a look.
launch_lost() {
  FAILURES=$(grep -F "error: -[" "$OUTPUT") || return 1
  [ "$(printf '%s\n' "$FAILURES" | wc -l)" -eq 1 ] || return 1
  case "$FAILURES" in *"] : Application 'com.drstanfield.healthroadmap' does not have a process ID") ;; *) return 1 ;; esac
}
for PAIR in $TESTS; do
  CLASS=${PAIR%/*}
  TEST=${PAIR#*/}
  run_test
  if launch_lost; then
    echo "retrying once, the app had no process ID at launch: $CLASS.$TEST"
    run_test
  fi
  if grep -q "TEST EXECUTE SUCCEEDED" "$OUTPUT"; then
    echo "passed: $CLASS.$TEST"
  else
    echo "FAILED: $CLASS.$TEST"
    # Why: the assertions it stopped at, or its last lines when it named none.
    WHY=$(grep -F "error: " "$OUTPUT" | head -5)
    printf '%s\n' "${WHY:-$(tail -5 "$OUTPUT")}" | sed 's/^/    /'
    FAILED=1
  fi
done
[ "$FAILED" = 0 ] && echo "All UI tests passed." || exit 1
