# Issue 9 — Task service: claim, ask/answer, success/fail

## Goal

The server-side task operations the CLI and HTTP layer will expose: atomic claim selection, the blocking-ask registry, and the exact completion sequence.

## Context

plan.md §7 (completion sequence steps 1–5, lifecycle), §13 (task selection semantics), §8 (blocking ask). This issue is pure service logic — HTTP arrives in issue 12.

## Scope / Deliverables

`TaskService` over `{ log, taskBoard, taskRegistry }`:

- `claim({ taskId?, type?, strictFilters?, lenientFilters? })`:
  - With `taskId`: claim that task if pending (else typed error).
  - Without: oldest pending (FIFO by dispatch position) matching `type` + filters (strict vs lenient semantics from issue 7's query helpers).
  - Selection + claim are **atomic** (single-process mutex is sufficient — one async critical section serializing claims) so concurrent claims can't grab the same task.
  - Appends `orchid.TaskClaimed`; returns the task snapshot (input, prompt, context, taskType) — prompt *generation* for agents is issue 15.
  - No match ⇒ typed `NoPendingTask` error (CLI exits non-zero on it — that drives the worker-loop pattern).
- `ask(taskId, question, context?)`:
  - Task must be non-terminal; re-asking while an ask is open replaces it idempotently? **No** — error on a second distinct ask; re-registering the *same* question is idempotent (supports `orchid wait` resume semantics without duplicating events).
  - Appends `orchid.TaskAskPending` **and** the task's `onAsk` outcome event (payload `{ ...task.input, taskId, question, context }` validated against its schema) atomically, causation-chained, pipelineId copied from the task.
  - Registers an in-process waiter resolvable by `answer`.
- `waitForAnswer(taskId, { signal, timeoutMs })` — resolves with the answer if/when `TaskAnswered` lands (also checks the fold first, so an answer that arrived while nobody was waiting still resolves immediately); times out cleanly for long-poll re-entry.
- `answer(taskId, answer)` — requires an open ask; appends `orchid.TaskAnswered`; wakes waiters.
- `succeed(taskId, data)` / `fail(taskId, data)` — the plan §7 sequence, exactly:
  1. Unknown task ⇒ error; already terminal ⇒ error (no double completion). Accepted from **any non-terminal state**, `pending` included.
  2. Merge `{ ...task.input, ...data }`, validate against the outcome event schema (`onSuccess` / `onFail`). Invalid ⇒ typed validation error carrying the zod issues, task state unchanged, plus a diagnostic event on the bus (`orchid.TaskCompletionRejected { taskId, issues }` — add to issue 7's system events).
  3. Valid ⇒ **two events appended atomically**: `orchid.TaskSucceeded { taskId, data }` (or `TaskFailed`), then the outcome event with `causationId` = the lifecycle event's id, inherited `correlationId`, the task's `pipelineId` and `taskId`.
  4. An open ask is implicitly cancelled (fold handles it — issue 7); any waiter is rejected with "task completed".

## Out of scope

HTTP endpoints & long-poll transport (issue 12); pipeline delivery of the outcome (issue 10); orphaned-outcome flagging (issue 10).

## Acceptance criteria

Unit tests with in-memory log:
- 100 concurrent `claim()` calls against 100 pending tasks: every task claimed exactly once.
- Claim filters: explicit (strict) filter excludes tasks lacking the field; lenient filter does not.
- Full ask → waitForAnswer → answer round trip, including: answer-before-wait resolves immediately; wait timeout then re-wait resumes.
- Success from pending; double completion rejected; invalid `data` returns the zod issues, leaves state unchanged, and emits the diagnostic event; valid completion appends exactly the two causation-chained events with correct pipelineId.
- Completing with an open ask rejects the pending waiter.

## Depends on

Issues 7, 8.
