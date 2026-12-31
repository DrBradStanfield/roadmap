#!/bin/bash
# A picture of the debug app: android/scripts/shot.sh <out.png> [step...]. Install it first (gradlew installDebug).
# Each step is one device shell command, run in order once the app has settled:
#   shot.sh out.png "input swipe 540 1900 540 900 600" "input tap 540 1200"
# It shows the made-up record; HR_SHOT_SAMPLE=false shows the app's own.
# HR_SHOT_NIGHT=yes is dark mode, HR_SHOT_FONT=2.0 the text size. Both go back to normal afterwards.
set -eu
out="${1:?usage: shot.sh <out.png> [step...]}"
shift
here="$(cd "$(dirname "$0")" && pwd)"
adb="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
# shellcheck disable=SC2016
"$here/emu-run.sh" -- bash -c '
  set -eu
  adb="$1" out="$2" app=com.drstanfield.healthroadmap
  shift 2
  on() { "$adb" -s {serial} shell "$@" >/dev/null; }
  trap "on cmd uimode night no; on settings put system font_scale 1.0" EXIT
  on am force-stop "$app"
  on cmd uimode night "${HR_SHOT_NIGHT:-no}"
  on settings put system font_scale "${HR_SHOT_FONT:-1.0}"
  on am start -W -n "$app/.MainActivity" --ez sample "${HR_SHOT_SAMPLE:-true}"
  sleep "${HR_SHOT_SETTLE_SECONDS:-5}"
  for step; do on "$step"; sleep 1.5; done
  "$adb" -s {serial} exec-out screencap -p >"$out"' shot "$adb" "$out" "$@"
echo "$out"
