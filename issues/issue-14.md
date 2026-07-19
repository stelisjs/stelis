# Issue 14 — CLI: `tasks`, `claim`, `answer` + git context inference

## Goal

The selection-side CLI: list tasks, claim work (with git-aware filtering), answer agent questions.

## Context

plan.md §13 (task selection, git context inference), §8 (bring-your-own-session claim), workflow.md "agent flow".

## Scope / Deliverables

- Generic filter parsing shared by `tasks`/`claim` (and `claude` in issue 15): `--type <t>` plus **unknown flags as equality filters** on task input fields (`--repo web` → `{ repo: "web" }`). Explicit flags are strict filters.
- **Git context inference**: when cwd is inside a git repo, infer `owner`/`repo` (parsed from the `origin` remote URL, both SSH and HTTPS forms) and `branch` (current). Inferred values become **lenient** filters (only exclude tasks whose input declares the field with a different value). An explicit flag conflicting with an inferred value is a **hard error** naming both values — no silent override. `--no-git-context` opt-out.
- `orchid tasks [--type t] [--<field> v ...]` — GET `/api/tasks`; table output: id, type, status, input summary, open question if any, and for pending tasks the `orchid claude <id>` hint.
- `orchid claim [task-id] [--type t] [--<field> v ...]` — POST `/api/tasks/claim`; on success prints the task id and its **generated prompt** (from issue 15's generator — if building this issue first, print raw prompt/context and upgrade in issue 15) for paste-into-your-own-session use. No matching task ⇒ non-zero exit with a quiet "no pending task" message (the worker-loop pattern polls on this).
- `orchid answer <task-id> "answer"` — POST answer; 409 mapped to "no open question for t-…".
- (`--code-checkpoint` on claim arrives in issue 17.)

## Out of scope

`orchid claude`, prompt generation, `ask`/`wait`/`success`/`fail` (issue 15); checkpoints (issues 16–17).

## Acceptance criteria

Integration tests running the built binary against a live test server:
- `tasks` lists a dispatched task; `--type` and field filters narrow correctly.
- `claim` claims FIFO-oldest; explicit `--repo` mismatch excludes a task that lenient git-inference would have matched.
- Inside a fixture git repo (temp dir with origin remote + branch): inference filters applied; task without a `repo` input field still claimable; conflicting explicit flag errors.
- `claim` with nothing pending exits non-zero; `answer` resolves a blocked wait (verified via a parallel HTTP wait call).

## Depends on

Issues 12, 13.
