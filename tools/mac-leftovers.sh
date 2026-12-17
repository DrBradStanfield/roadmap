#!/bin/sh
# US-71: lists processes more than a day old that a killed test or check left behind. Read-only: it never
# sends a signal and prints no command to run. The owner looks at each line and decides.
# A line is listed only when the program itself is a known leftover: a Playwright browser (its path holds
# /ms-playwright/), Playwright's pw_run.sh, or a loop started under a sim-run test folder (/sim-run-test-).
# A file that only has such a name among its arguments (an editor, a server) is not listed.
# MAC_LEFTOVERS_PS supplies the same columns as ps (pid ppid etime %cpu command), for the test.
export LC_ALL=C
if [ "${MAC_LEFTOVERS_PS+x}" = x ]; then
  listing=$MAC_LEFTOVERS_PS
else
  listing=$(ps -xww -U "$(id -u)" -o pid=,ppid=,etime=,%cpu=,command=) || exit 2
fi

printf '%s\n' "$listing" | awk '
  # BSD ps prints [[dd-]hh:]mm:ss. Exactly one day is still too young.
  $1 ~ /^[1-9][0-9]*$/ && $3 ~ /^[0-9]+-[0-9]+:[0-9]+:[0-9]+$/ {
    split($3, age, "-")
    if (age[1]+0 < 1 || (age[1]+0 == 1 && age[2] == "00:00:00")) next
    shell = ($5 ~ /(^|\/)(sh|bash)$/)
    browser = ($5 ~ /\/ms-playwright\//)
    runner = ($5 ~ /(^|\/)pw_run\.sh$/ || (shell && $6 ~ /(^|\/)pw_run\.sh$/))
    simloop = (shell && $6 == "-c" && $0 ~ /\/sim-run-test-/)
    if (!browser && !runner && !simloop) next
    pid=$1; elapsed=$3; cpu=$4
    for (i=1; i<=4; i++) sub(/^[[:space:]]*[^[:space:]]+[[:space:]]+/, "")
    if (!found) print "PID AGE %CPU COMMAND"
    print pid, elapsed, cpu, $0
    found = 1
  }
  END {
    if (found) { print "Check each line is not in use before you stop it."; exit 1 }
  }
'
