#!/bin/sh
# US-71: report candidates for the owner to review. Never send a signal.
# MAC_LEFTOVERS_PS supplies the same columns as ps, including an empty listing.
export LC_ALL=C
if [ "${MAC_LEFTOVERS_PS+x}" = x ]; then
  listing=$MAC_LEFTOVERS_PS
else
  listing=$(ps -xww -U "$(id -u)" -o pid=,ppid=,etime=,%cpu=,command=) || exit 2
fi

printf '%s\n' "$listing" | awk '
  # BSD ps prints [[dd-]hh:]mm:ss. Exactly one day is still too young.
  $1 ~ /^[1-9][0-9]*$/ && $1 > 1 && $3 ~ /^[0-9]+-[0-9]+:[0-9]+:[0-9]+$/ {
    split($3, age, "-")
    if (age[1]+0 < 1 || (age[1]+0 == 1 && age[2] == "00:00:00")) next
    pid=$1; elapsed=$3; cpu=$4
    scratch = ($2 == 1 && $5 ~ /(^|\/)node$/ && $6 ~ /(^|\/)(tmp|scratch|\.scratch|var\/folders)\/.*\.[cm]?[jt]s$/)
    for (i=1; i<=4; i++) sub(/^[[:space:]]*[^[:space:]]+[[:space:]]+/, "")
    if (!scratch && !/ms-playwright|pw_run\.sh|\/sim-run-test-/) next
    if (!ids) print "PID AGE %CPU COMMAND"
    print pid, elapsed, cpu, $0
    ids = ids " " pid
  }
  END {
    if (ids != "") { print "kill" ids; exit 1 }
  }
'
