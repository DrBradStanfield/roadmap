#!/bin/bash
# The one door to the one Android emulator on this Mac, HR_Shared_Android. Runs take turns on a kernel lock.
#   android/scripts/emu-run.sh -- <command...>   {serial} becomes the emulator's serial; ANDROID_SERIAL is set too
#   android/scripts/emu-run.sh status            the emulator, and who holds it
#   android/scripts/emu-run.sh stop              shut it down, once nobody holds it
# It stays booted between runs and shuts down after HR_EMU_IDLE_MIN (10) minutes unused.
# Also: HR_EMU_WAIT_MIN (30) for the lock and the load, HR_EMU_RUN_LIMIT_SECONDS (1800), HR_EMU_MAX_LOAD (15).
set -u
export JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
NAME=HR_Shared_Android PORT=5584 SERIAL=emulator-5584
IMAGE="system-images;android-37.0;google_apis_ps16k;arm64-v8a"
HOME_DIR="$HOME/Library/Caches/health-roadmap-emu"
WAIT_SECONDS=$(( ${HR_EMU_WAIT_MIN:-30} * 60 )) IDLE_SECONDS=$(( ${HR_EMU_IDLE_MIN:-10} * 60 ))
RUN_LIMIT="${HR_EMU_RUN_LIMIT_SECONDS:-1800}" MAX_LOAD="${HR_EMU_MAX_LOAD:-15}" BOOT_LIMIT=300
START=$(date +%s)
ADB="$ANDROID_HOME/platform-tools/adb"
mkdir -p "$HOME_DIR"

# Any call can start the adb daemon, which would then hold the lock.
adb() { "$ADB" "$@" 9>&-; }
die() { echo "emu-run: $1" >&2; exit "${2:-1}"; }
left() { echo $(( WAIT_SECONDS - $(date +%s) + START )); }
running() { adb devices 2>/dev/null | grep -q "^$SERIAL"; }
booted() { [ "$(adb -s "$SERIAL" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; }

lock() {
  exec 9>>"$HOME_DIR/lock"
  lockf -s -t 0 9 && return
  echo "emu-run: waiting for $(cat "$HOME_DIR/holder" 2>/dev/null)" >&2
  until lockf -s -t 0 9; do
    [ "$(left)" -gt 0 ] || die "gave up waiting for the emulator" 75
    sleep 1
  done
}

wait_for_load() {
  local load
  while load=$(sysctl -n vm.loadavg | awk '{ print $2 }') && awk -v l="$load" -v m="$MAX_LOAD" 'BEGIN { exit !(l >= m) }'; do
    [ "$(left)" -gt 0 ] || die "gave up: the load is $load" 75
    echo "emu-run: waiting, the load is $load" >&2
    sleep 30
  done
}

shut_down() {
  running || return 0
  adb -s "$SERIAL" emu kill >/dev/null 2>&1
  for _ in $(seq 30); do running || return 0; sleep 1; done
  die "the emulator did not shut down"
}

boot() {
  booted && return
  shut_down
  if [ ! -d "$HOME/.android/avd/$NAME.avd" ]; then
    echo no | AVDMANAGER_OPTS="-Dcom.android.sdkmanager.toolsdir=$ANDROID_HOME/cmdline-tools/latest" avdmanager create avd --name "$NAME" --package "$IMAGE" --device "medium_phone" >"$HOME_DIR/create.log" 2>&1 ||
      die "could not create $NAME: $(tail -3 "$HOME_DIR/create.log")"
  fi
  # Its own process group and none of our descriptors, so it outlives this run without holding the lock.
  perl -e 'setpgrp(0, 0); exec @ARGV' "$ANDROID_HOME/emulator/emulator" "@$NAME" -port "$PORT" -memory 2048 \
    -no-window -no-audio -no-boot-anim -no-snapshot -no-metrics </dev/null >"$HOME_DIR/emulator.log" 2>&1 9>&- &
  local deadline=$(( $(date +%s) + BOOT_LIMIT ))
  until booted; do
    [ "$(date +%s)" -lt "$deadline" ] || { shut_down; die "no boot in $BOOT_LIMIT s: $(tail -3 "$HOME_DIR/emulator.log")"; }
    sleep 2
  done
}

# Runs the command in its own process group, all of which goes at the limit or when this script is stopped.
limited() {
  perl -e 'my $t = shift; my $p = fork // exit 1; if (!$p) { setpgrp(0, 0); exec { $ARGV[0] } @ARGV or exit 127 }
    setpgrp($p, $p); my $end = sub { kill "TERM", -$p; sleep 5; kill "KILL", -$p; exit shift };
    $SIG{ALRM} = sub { print STDERR "emu-run: stopped at the time limit\n"; $end->(124) };
    $SIG{$_} = sub { $end->(130) } for qw(INT TERM HUP);
    alarm $t; waitpid($p, 0); exit($? & 127 ? 128 + ($? & 127) : $? >> 8)' "$RUN_LIMIT" "$@"
}

# Shuts the emulator down once it has gone unused, unless a later run took over.
idle_out() {
  local mark="$$-$(date +%s)"
  echo "$mark" >"$HOME_DIR/last"
  ( trap '' HUP
    sleep "$IDLE_SECONDS"
    exec 9>>"$HOME_DIR/lock"
    lockf -s -t 0 9 && [ "$(cat "$HOME_DIR/last")" = "$mark" ] && shut_down ) </dev/null >/dev/null 2>&1 9>&- &
}

case "${1:-}" in
  status)
    if running; then echo "$NAME is running as $SERIAL"; else echo "$NAME is off"; fi
    if ( exec 8>>"$HOME_DIR/lock"; lockf -s -t 0 8 ); then echo "free"; else echo "held by $(cat "$HOME_DIR/holder")"; fi ;;
  stop) lock; shut_down ;;
  --)
    shift
    [ $# -gt 0 ] || die "no command"
    wait_for_load
    lock
    echo "pid $$ since $(date +%H:%M): $*" >"$HOME_DIR/holder"
    boot
    # A system "isn't responding" pop-up, left by a busy Mac, takes the focus from every test after it.
    adb -s "$SERIAL" shell settings put global hide_error_dialogs 1
    adb -s "$SERIAL" shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null
    export ANDROID_SERIAL="$SERIAL"
    limited "${@//\{serial\}/$SERIAL}" 9>&-
    code=$?
    idle_out
    exit "$code" ;;
  *) die "usage: emu-run.sh -- <command...> | status | stop" ;;
esac
