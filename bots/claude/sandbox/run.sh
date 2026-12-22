#!/bin/sh
# run.sh, once per session
# - sbx exec -it -w <folder> -e <variables> <sandbox> … start.sh <claude's arguments> starts Claude Code inside.
# - sbx exec <sandbox> … kill <process id> runs when the framework stops the session.
# - sbx exec <sandbox> rm -f <file> removes the process id file when a session ends by itself.
sbx=$1
sandbox=$2
variables=$3
shift 3
start=$(dirname "$0")/start.sh
pid=/tmp/stelis-session-$$-$(date +%s)

pass=
for name in $(echo "$variables" | tr , ' '); do
  pass="$pass -e $name"
done

# What `sbx exec` started goes on in the sandbox after `sbx exec` is stopped, so a stop ends Claude Code there.
stop() {
  "$sbx" exec "$sandbox" sh -c 'kill "$(cat "$0")"; rm -f "$0"' "$pid" >/dev/null 2>&1
  exit 143
}
trap stop TERM HUP INT

# shellcheck disable=SC2086
"$sbx" exec -it -w "$PWD" $pass "$sandbox" sh -c 'echo $$ > "$0"; exec sh "$@"' "$pid" "$start" "$@"
status=$?
"$sbx" exec "$sandbox" rm -f "$pid" >/dev/null 2>&1
exit $status
