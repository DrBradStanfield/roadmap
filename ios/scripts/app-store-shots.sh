#!/bin/sh
# Takes the App Store screenshots (ios/app-store.md step 6): app-store-sim.sh sets the shared simulator up, the opt-in
# AppStoreScreenshots UI test takes the captures into ios/build/app-store-shots/, and app-store-compose/ frames them
# at 1206 × 2622 in ios/build/app-store-assets/screenshots/.
#   ios/scripts/app-store-shots.sh                  capture, then frame
#   ios/scripts/app-store-shots.sh --compose-only   frame the last captures
set -eu
cd "$(dirname "$0")/.."
OUT=build/app-store-shots
if [ "${1:-}" = "" ]; then
  # Frees the simulator before the drawing starts.
  scripts/sim-run.sh -- scripts/app-store-shots.sh --capture
elif [ "$1" = "--capture" ]; then
  . scripts/app-store-sim.sh
  RESULT="$DERIVED/app-store-shots.xcresult"
  rm -rf "$RESULT"
  TEST_RUNNER_APP_STORE_SHOTS=1 xcodebuild test-without-building -project HealthRoadmap.xcodeproj \
    -scheme HealthRoadmap -destination "id=$ID" -derivedDataPath "$DERIVED" \
    -parallel-testing-enabled NO -resultBundlePath "$RESULT" \
    -only-testing:HealthRoadmapUITests/AppStoreScreenshots -quiet
  rm -rf "$OUT" && mkdir -p "$OUT"
  xcrun xcresulttool export attachments --path "$RESULT" --output-path "$OUT" >/dev/null
  # Name each picture by its step ("1 my health.png", ...).
  node -e '
const fs = require("fs"), path = require("path"), dir = process.argv[1];
for (const test of JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")))
  for (const a of test.attachments) {
    const name = a.suggestedHumanReadableName.replace(/_\d+_[0-9A-F-]+(\.\w+)$/i, "$1");
    fs.renameSync(path.join(dir, a.exportedFileName), path.join(dir, name));
  }
fs.rmSync(path.join(dir, "manifest.json"));
' "$OUT"
  exit
fi
ASSETS=build/app-store-assets
mkdir -p "$ASSETS/screenshots"
swiftc -O scripts/app-store-compose/*.swift -o "$ASSETS/compose" -suppress-warnings
"$ASSETS/compose" screenshots "$OUT" "$ASSETS/screenshots" HealthRoadmap/Assets.xcassets/AppIcon.appiconset/AppIcon.png
