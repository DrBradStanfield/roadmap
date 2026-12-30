# Sourced by app-store-shots.sh and app-store-video.sh, inside sim-run.sh, from ios/: builds the app, installs it
# fresh on the shared simulator with the fictional record, sets the 9:41 status bar, adds the fictional lab report to
# Photos and answers the app's lab read on this Mac with fixtures/app-store.lab.json. Nothing sent is read or kept.
APP_ID=com.drstanfield.healthroadmap
# One DerivedData per sim-run slot: two runs in one checkout must not share it.
DERIVED="${TMPDIR:-/tmp}/HealthRoadmap-store-$(pwd | shasum | cut -c1-8)-${SIM_SLOT:-1}"
ID=$SIM_UDID
SCRATCH="${TMPDIR:-/tmp}/app-store-assets"
mkdir -p "$SCRATCH"

node scripts/build-engine.mjs >/dev/null
xcodebuild build-for-testing -project HealthRoadmap.xcodeproj -scheme HealthRoadmap \
  -destination "id=$ID" -derivedDataPath "$DERIVED" -quiet
xcrun simctl bootstatus "$ID" -b >/dev/null
# Set before the first change to the shared device, so a failed run still undoes it. Photos has no
# remove: the fictional report stays until the device is erased.
SERVER= RECORDER=
trap 'kill $SERVER 2>/dev/null || true; wait $SERVER 2>/dev/null || true; [ -z "$RECORDER" ] || kill -INT $RECORDER 2>/dev/null || true
      xcrun simctl status_bar "$ID" clear || true; xcrun simctl spawn "$ID" defaults delete "$APP_ID" 2>/dev/null || true
      scripts/clean-test-clones.sh' EXIT
xcrun simctl uninstall "$ID" "$APP_ID" 2>/dev/null || true
xcrun simctl install "$ID" "$DERIVED/Build/Products/Debug-iphonesimulator/HealthRoadmap.app"

# A first launch makes the app's folders; then the fictional record replaces its empty one.
xcrun simctl launch "$ID" "$APP_ID" --ui-testing >/dev/null
DATA=$(xcrun simctl get_app_container "$ID" "$APP_ID" data)
for _ in 1 2 3 4 5 6 7 8 9 10; do [ -d "$DATA/Library/Application Support/Record" ] && break; sleep 1; done
xcrun simctl terminate "$ID" "$APP_ID"
node -e '
const fs = require("fs");
const [sample, values, out] = process.argv.slice(1);
const record = JSON.parse(fs.readFileSync(sample, "utf8"));
record.measurements = JSON.parse(fs.readFileSync(values, "utf8")).measurements.map(([metricType, value, day]) => ({ source: "manual",
  status: "active", correctsId: null, externalId: null, id: `store-${metricType}-${day}`, metricType, value, recordedAt: day, createdAt: `${day}T08:00:00Z` }));
record.medications = [];
fs.writeFileSync(out, JSON.stringify(record));
' ../docs/examples/health-roadmap.sample.json scripts/fixtures/app-store.values.json "$DATA/Library/Application Support/Record/health-roadmap.json"
xcrun simctl spawn "$ID" defaults write "$APP_ID" welcomed -bool YES
xcrun simctl spawn "$ID" defaults write "$APP_ID" onboarded -bool YES
xcrun simctl status_bar "$ID" override --time 9:41 --dataNetwork wifi --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState discharging --batteryLevel 100

swift scripts/app-store-report.swift scripts/fixtures/app-store.lab.json "$SCRATCH/report.png" >/dev/null
xcrun simctl addmedia "$ID" "$SCRATCH/report.png"
node -e '
const answer = JSON.stringify({ status: 200, body: { success: true, data: JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")) } });
require("http").createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    if (req.method !== "POST" || req.url !== "/api/app/v1/lab-read") { res.writeHead(404).end(); return; }
    res.writeHead(200, { "Content-Type": "application/x-ndjson" });
    res.write("{\"accepted\":true}\n");
    setTimeout(() => res.end(answer + "\n"), 2500);
  });
}).listen(3101, "127.0.0.1", () => console.log("ready"));
' scripts/fixtures/app-store.lab.json > "$SCRATCH/lab.log" 2>&1 &
SERVER=$!
# A taken port must stop the run: the upload would reach whatever holds it.
for _ in 1 2 3 4 5; do grep -q ready "$SCRATCH/lab.log" && break; sleep 1; done
grep -q ready "$SCRATCH/lab.log" || { echo "The local lab answer could not take 127.0.0.1:3101:"; cat "$SCRATCH/lab.log"; exit 1; }
