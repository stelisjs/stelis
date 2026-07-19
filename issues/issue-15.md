# Issue 15 — CLI: `ask`/`wait`/`success`/`fail`, prompt generation, `orchid claude`

## Goal

The in-session agent surface: blocking ask, resumable wait, validated completion — and `orchid claude` to launch a session with a generated prompt.

## Context

plan.md §8 (agent sessions, blocking ask, resumable wait), §7 (completion + retry loop), workflow.md "agent flow" and the CLI summary.

## Scope / Deliverables

- **Prompt generation** (shared by `claim` output, `claude`, dashboard task board): from a task snapshot, compose:
  1. the task's `prompt` (+ `context` if set),
  2. the input as readable JSON,
  3. reporting instructions: use `orchid ask --task <id> "…" [--context "…"]` for human decisions (it blocks; **if the call times out, resume with `orchid wait <id>` — do not re-ask**), finish with `orchid success --task <id> --data '{…}'` (fix `--data` and retry if validation rejects), or `orchid fail --task <id> --data '{"reason": …}'`.
- `orchid ask --task <id> "question" [--context "..."]` — POST ask (202 = registered), then immediately long-poll `wait` in a loop (re-poll on 204) until answered; print the answer to stdout; exit 0. Task-completed-while-waiting (410) → informative exit.
- `orchid wait <task-id>` — resume the poll only (no re-ask); same output behavior.
- `orchid success --task <id> [--data '{...}']` / `orchid fail --task <id> [--data '{...}']`:
  - `--data` parsed as JSON (parse error → non-zero with message).
  - 400 validation failure → print the zod issues, exit non-zero (agent retries with corrected data).
  - 200 → exit 0; print an "orphaned outcome — pipeline no longer live, a human should re-trigger" note when the response flags it.
  - (`--code-checkpoint` arrives in issue 17.)
- `orchid claude [task-id] [--type t] [--<field> v ...]` — claim (same selection semantics/flags as issue 14, git inference included), then `spawn`/exec the interactive `claude` CLI with the generated prompt as the initial prompt, stdio inherited. `claude` binary missing → clear error, task stays claimed, print the prompt so the human can paste it elsewhere.

## Out of scope

Code checkpoints (issues 16–17); dashboard rendering of prompts (issue 21).

## Acceptance criteria

Integration tests via the built binary against a live server:
- `ask` blocks; answering from a second process (`orchid answer`) unblocks it, and the answer is exactly what was printed to stdout.
- Kill an `ask` mid-poll → `wait` resumes and receives the answer; no duplicate `TaskAskPending`/onAsk events in the log.
- `success` with invalid data exits non-zero showing the field error; retry with fixed data exits 0; log shows the TaskSucceeded → outcome pair.
- `claude` with a stubbed `claude` executable on PATH (fixture script capturing argv) receives a prompt containing the task prompt, input JSON, task id, and the wait-resume instruction.

## Depends on

Issues 12, 13, 14.
