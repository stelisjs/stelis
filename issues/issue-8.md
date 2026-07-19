# Issue 8 — Ambient dispatch scope and task dispatch

## Goal

`rebase(input)` works: a direct call appends `orchid.TaskDispatched`, with `pipelineId`/causation stamped ambiently when called inside a pipeline — the AsyncLocalStorage "react-hooks trick".

## Context

plan.md §7 (dispatch = direct call; ambient scope stamps pipelineId), §9 (correlation outward is automatic), workflow.md "tasks" dispatch bullet.

## Scope / Deliverables

- `DispatchScope` on `AsyncLocalStorage`, carrying `{ pipelineId?, causationId?, correlationId?, source }`.
  - `runInScope(ctx, fn)` — used by the pipeline router (issue 10) to wrap actor event delivery, and by `orchid start` for feeder/root contexts.
- Orchid runtime installation: `installRuntime({ log, taskBoard, registry })` module-level singleton set by `orchid start` (and tests). The `TaskDef` dispatch hook (issue 6) resolves it; calling a task with no runtime installed keeps throwing the clear error from issue 6.
- Dispatch implementation:
  1. Validate input against the task's input schema (zod error thrown to the caller).
  2. Allocate the next task id from the task board (issue 7).
  3. Append `orchid.TaskDispatched { taskId, taskType, input, prompt, context }` with envelope `taskId`, plus `pipelineId`/`causationId`/`correlationId`/`source` read from the ambient scope (absent scope ⇒ standalone, uncorrelated task — root event).
  4. Return `{ taskId }` synchronously-awaitable (promise).
- `taskType` resolution: the task registry from config maps `TaskDef` identity → key. Dispatching a preset that is **not** in the registry: resolve to the nearest registered ancestor definition if unambiguous, else reject with an error telling the user to register the preset in `config.tasks`. Presets in the registry under their own key (the normal case: `tasks.rebase`) use that key.

## Out of scope

Claim/ask/answer/success/fail (issue 9); the pipeline router that creates scopes per actor (issue 10).

## Acceptance criteria

Unit tests with in-memory log + board:
- Dispatch inside `runInScope({ pipelineId: "p-1", … })` produces a `TaskDispatched` envelope carrying that pipelineId and inherited correlationId; outside any scope it is a root event with no pipelineId.
- Sequential ids `t-1`, `t-2`, … including after a board rebuilt from history containing `t-5`.
- Invalid input rejects before anything is appended.
- Unregistered ambiguous preset dispatch throws the actionable error.

## Depends on

Issues 4, 6, 7.
