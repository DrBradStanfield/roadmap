#!/bin/bash
# A picture of the debug app as it opens: android/scripts/shot.sh <out.png>. Install it first (gradlew installDebug).
set -eu
out="${1:?usage: shot.sh <out.png>}"
here="$(cd "$(dirname "$0")" && pwd)"
adb="${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb"
app=com.drstanfield.healthroadmap
# shellcheck disable=SC2016
"$here/emu-run.sh" -- bash -c '
  "$1" -s {serial} shell am force-stop "$2"
  "$1" -s {serial} shell am start -W -n "$2/.MainActivity" >/dev/null
  sleep "${HR_SHOT_SETTLE_SECONDS:-5}"
  "$1" -s {serial} exec-out screencap -p >"$3"' shot "$adb" "$app" "$out"
echo "$out"
