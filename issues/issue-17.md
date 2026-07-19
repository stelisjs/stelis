# Issue 17 — Code checkpoints: CLI side (git collection)

## Goal

The CLI half: collect before/after state from git at claim and completion, upload it, wire the `--code-checkpoint` flag.

## Context

plan.md §7b, workflow.md "code checkpoints". Default **true inside a git repo**, inapplicable outside, `--code-checkpoint=false` disables.

## Scope / Deliverables

- Flag on `claim` / `claude` / `success` / `fail`: `--code-checkpoint[=false]`. Resolution: explicit value wins; otherwise `true` iff cwd is inside a git work tree; `--code-checkpoint` (explicit true) outside a git repo is an error.
- **At claim** (after a successful claim):
  - Record `baseSha` = current HEAD.
  - Collect already-dirty files: staged, unstaged, and untracked (`git status --porcelain -z`), read their current working contents.
  - Upload as phase `"claim"` with `before:` parts (status per file: modified/added/deleted/renamed→treated as delete+add).
  - Stash `baseSha` locally for the completion call: write `.orchid/checkpoint-<task-id>.json` in the repo (gitignored via advice in templates) *and* accept `baseSha` recovery from the claim-phase `CodeCheckpointed` event via the server if the local file is gone.
- **At success/fail** (before the completion request, so a validation-rejected completion doesn't upload twice — upload after the 200):
  - Commits `baseSha..HEAD`: `[{ sha, message, files }]` from `git log --name-only`.
  - Changed set = union of files touched by those commits + currently uncommitted changes.
  - Upload `after:` parts with current contents (deleted files: marked by status, no content part); for files **not** in the claim-phase dirty set, also upload the `baseSha` version (`git show <baseSha>:<path>`; absent at base = added) as `before:` parts — every changed file ends with a complete before/after pair.
  - Phase `"success"` / `"fail"` accordingly.
- Failures in checkpointing (git errors, server 4xx/5xx) must **never fail the primary command**: warn on stderr, continue — claim/success/fail semantics are untouched.
- Respect server-side skip responses silently (oversized/binary noted in the event, not a CLI error).

## Out of scope

Server storage/statics (issue 16); diff UI (issues 21/23).

## Acceptance criteria

Integration tests using scripted temp git repos + live server:
- Claim in a repo with one staged, one unstaged, one untracked file → claim-phase checkpoint holds all three `before` contents; `baseSha` = HEAD.
- Commit two changes then `orchid success` → after-phase event lists both commits; a file dirty at claim has claim-time `before`; a file first touched by the commits has `baseSha`-version `before`; both `after` contents match the working tree.
- `--code-checkpoint=false` → no checkpoint events; outside a git repo the default silently stays off.
- Server down for the checkpoint upload (kill between claim and upload via fault injection) → warning printed, command still exits per its own semantics.

## Depends on

Issues 14, 15, 16.
