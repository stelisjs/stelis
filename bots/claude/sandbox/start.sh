#!/bin/sh
# start.sh, in the sandbox in the session's folder, once per session, from run.sh
# - sh trust-repository.sh trusts the session's repository.
# - --resume <id> becomes --session-id <id> when that conversation is not in this sandbox, where claude would end with an error.
# - exec claude <claude's arguments> starts Claude Code.
sh "$(dirname "$0")/trust-repository.sh"

resume=
previous=
for each do
  [ "$previous" = --resume ] && resume=$each
  previous=$each
done
if [ -n "$resume" ] && ! ls "$HOME"/.claude/projects/*/"$resume".jsonl >/dev/null 2>&1; then
  for each do
    shift
    [ "$each" = --resume ] && each=--session-id
    set -- "$@" "$each"
  done
fi

exec claude "$@"
