# Issue 7 — System task events and the task-lifecycle fold

## Goal

The reserved `orchid.*` lifecycle events and the pure fold that turns the log into the task board — the reason task state survives restarts.

## Context

plan.md §7 (task state = fold over system events, no tasks table), §6 (restart semantics), workflow.md "tasks" lifecycle.

## Scope / Deliverables

- System event definitions (via issue 2's internal `systemEvent()`):
  - `orchid.TaskDispatched { taskId, taskType, input, prompt?, context? }` (pipelineId/correlation live in the envelope)
  - `orchid.TaskClaimed { taskId }`
  - `orchid.TaskAskPending { taskId, question, context? }`
  - `orchid.TaskAnswered { taskId, answer }`
  - `orchid.TaskSucceeded { taskId, data }`
  - `orchid.TaskFailed { taskId, data }`
  - (`orchid.CodeCheckpointed` is defined in issue 16; `orchid.FeederCrashed` in issue 18.)
- Task ID scheme: `t-<n>` where `n` is a monotonically increasing integer derived at dispatch time (next integer after the highest seen in the fold — deterministic on replay, single process so no race).
- `foldTask(state, envelopedEvent)` pure reducer producing per-task state:
  - `status`: `pending → running → awaiting_human → running → succeeded | failed` per lifecycle; claiming is bookkeeping, not a gate — `TaskSucceeded`/`TaskFailed` are folded from **any non-terminal state**.
  - Fields: `taskType`, `input`, resolved `prompt`/`context`, `pipelineId?`, `correlationId`, `dispatchedAt`, `openAsk?: { question, context?, askedAt }`, terminal `data`.
  - `TaskAnswered` clears `openAsk` and records the answer; terminal events also clear any open ask (completion cancels the pending question, plan §7 step 5).
  - Events for unknown taskIds or invalid transitions (e.g. `TaskAnswered` with no open ask) are ignored with a warning hook — the fold must never throw on replay.
- `TaskBoard`: holds the folded map, applies live events from the bus subscription, supports full rebuild from `EventLog.read` at boot, and query helpers used later by claim/`orchid tasks`: filter by `taskType`, by input-field equality (strict and lenient modes — lenient only excludes tasks whose input *declares* the field with a different value, plan §13), FIFO ordering by dispatch position.

## Out of scope

Appending any of these events (issues 8–9); HTTP (issue 12).

## Acceptance criteria

Unit tests (fold is pure — feed event sequences, assert state):
- Full happy path `Dispatched → Claimed → AskPending → Answered → Succeeded`.
- Success from `pending` (never claimed) works; success on already-terminal task leaves state unchanged (rejection happens in issue 9, the fold just ignores).
- Completion with an open ask clears the ask.
- Rebuild-from-history equals incremental folding of the same events.
- Query helpers: FIFO selection, `--type` filter, strict vs lenient field filters (task without the field matches lenient, not strict).

## Depends on

Issues 2, 4.
