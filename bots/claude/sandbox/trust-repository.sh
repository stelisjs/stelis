#!/bin/sh
# trust-repository.sh, in the sandbox in the session's folder, once per session, from start.sh
# - git rev-parse finds the repository of the folder; outside a repository nothing changes.
# - jq … hasTrustDialogAccepted = true answers "Trust this repository?" with yes in the sandbox's own ~/.claude.json,
#   which Claude Code asks even inside a folder it trusts and has no flag for.
# - until trusted … makes the change again, up to 3 times, when a running Claude Code rewrote the file over it.
config=$HOME/.claude.json

main=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || exit 0
main=$(dirname "$main")
top=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0

if ! command -v jq >/dev/null; then
  echo "stelis: the sandbox has no jq, so Claude Code asks whether to trust $main." >&2
  exit 0
fi

trusted() {
  jq -e --arg main "$main" --arg top "$top" \
    '.projects[$main].hasTrustDialogAccepted == true and .projects[$top].hasTrustDialogAccepted == true' \
    "$config" >/dev/null 2>&1
}

umask 077
[ -f "$config" ] || echo '{}' > "$config"
attempt=0
until trusted || [ "$attempt" -ge 3 ]; do
  jq --arg main "$main" --arg top "$top" \
    '.projects[$main].hasTrustDialogAccepted = true | .projects[$top].hasTrustDialogAccepted = true' \
    "$config" > "$config.$$" && mv "$config.$$" "$config"
  attempt=$((attempt + 1))
done
