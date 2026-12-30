#!/bin/sh
# Records the App Store video footage and builds, in ios/build/app-store-assets/video/ (ios/app-store.md step 6):
#   1. the app preview, 886 × 1920, with a silent stereo track;
#   2. the product page header, 3840 × 1646, still and video, and the universal and search stills.
# app-store-sim.sh sets the shared simulator up; the recording is cut at the AppStoreVideo UI test's VIDEO-MARK lines.
# Run app-store-shots.sh first: the header's phones show its captures.
#   ios/scripts/app-store-video.sh                  record, then build
#   ios/scripts/app-store-video.sh --compose-only   rebuild from the last recording
set -eu
cd "$(dirname "$0")/.."
ASSETS=build/app-store-assets
OUT=$ASSETS/video
WORK=$OUT/work
mkdir -p "$WORK"
if [ "${1:-}" = "" ]; then
  # Frees the simulator before the drawing starts.
  scripts/sim-run.sh -- scripts/app-store-video.sh --capture
elif [ "$1" = "--capture" ]; then
  . scripts/app-store-sim.sh
  rm -f "$WORK/raw.mp4"
  xcrun simctl io "$ID" recordVideo --codec=h264 --force "$WORK/raw.mp4" 2> "$SCRATCH/record.log" &
  RECORDER=$!
  for _ in $(seq 1 50); do grep -q "Recording started" "$SCRATCH/record.log" && break; sleep 0.2; done
  echo "VIDEO-MARK recording $(node -e 'console.log(Date.now() / 1000)')" > "$WORK/marks.txt"

  RESULT="$DERIVED/app-store-video.xcresult"
  rm -rf "$RESULT"
  TEST_RUNNER_APP_STORE_VIDEO=1 xcodebuild test-without-building -project HealthRoadmap.xcodeproj \
    -scheme HealthRoadmap -destination "id=$ID" -derivedDataPath "$DERIVED" \
    -parallel-testing-enabled NO -collect-test-diagnostics never -resultBundlePath "$RESULT" \
    -only-testing:HealthRoadmapUITests/AppStoreVideo > "$SCRATCH/test.log" 2>&1 && PASSED=1 || PASSED=0
  grep -o "VIDEO-MARK [a-z]* [0-9.]*" "$SCRATCH/test.log" | sort -u -k3 -n >> "$WORK/marks.txt"
  kill -INT $RECORDER; wait $RECORDER 2>/dev/null || true
  RECORDER=
  [ $PASSED = 1 ] || { grep -E "error|failed" "$SCRATCH/test.log" | tail -20; exit 1; }
  exit
fi
swiftc -O scripts/app-store-compose/*.swift -o "$ASSETS/compose" -suppress-warnings
"$ASSETS/compose" preview "$WORK/raw.mp4" "$WORK/marks.txt" "$OUT/app-preview-886x1920.mp4"
"$ASSETS/compose" header build/app-store-shots "$WORK/raw.mp4" "$WORK/marks.txt" "$OUT"
