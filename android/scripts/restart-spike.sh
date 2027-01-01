#!/bin/bash
# Install debug first. The receiver runs on the main looper.
set -eu
if [[ $# == 0 ]]; then
  exec "$(dirname "$0")/emu-run.sh" -- bash "$0" '{serial}'
fi
app=com.drstanfield.healthroadmap
serial=$1
on() { "${ANDROID_HOME:-$HOME/Library/Android/sdk}/platform-tools/adb" -s "$serial" shell "$@"; }
top() { on dumpsys activity activities | grep -m1 -E 'topResumedActivity=|mResumedActivity:'; }
request() { on am broadcast -a "$app.SPIKE" -p "$app"; }
health() {
  for attempt in 1 2 3; do
    if on uiautomator dump /dev/tty | grep -q 'My health'; then return; fi
  done
  echo "My health did not appear" >&2
  exit 1
}
launch() { on am start -W --activity-single-top -n "$app/.RestartSpike" >/dev/null; health; }
on am force-stop "$app"
launch
old=$(on pidof "$app")
on input keyevent HOME
sleep 1
before=$(top)
[[ $before != *"$app/"* ]]
request | grep -q 'result=42'
[[ $(top) == "$before" && $(on pidof "$app") == "$old" ]]
launch
[[ $(on pidof "$app") == "$old" ]]
[[ $(top) == *"$app/.RestartSpike"* ]]
start=$(on date +%s%3N)
request >/dev/null &
for ((i=0; i<60; i++)); do
  pid=$(on pidof "$app" || true)
  if [[ -n $pid && $pid != "$old" && $(top) == *"$app/.MainActivity"* ]]; then
    elapsed=$(( $(on date +%s%3N) - start ))
    health
    [[ $(top) == *"$app/.MainActivity"* ]]
    echo "Background stayed put. New process resumed after ${elapsed}ms. My health visible."
    exit 0
  fi
  sleep .1
done
echo "Restart did not return to MainActivity" >&2
exit 1
