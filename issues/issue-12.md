# Issue 12 — Task HTTP endpoints (atomic claim, long-poll wait)

## Goal

Expose the task service over HTTP — the surface the agent-facing CLI talks to.

## Context

plan.md §13 (task endpoints incl. atomic `POST /api/tasks/claim`), §8 (blocking ask, resumable wait), §7 (completion sequence status codes).

## Scope / Deliverables

Endpoints mapping 1:1 onto `TaskService` (issue 9), with typed service errors → HTTP statuses:

- `GET /api/tasks?type=&<field>=&strict=<csv>` — folded task list with the same filter semantics as claim (fields listed in `strict` use strict matching; others lenient). Returns snapshots incl. status, input, open ask, prompt/context.
- `POST /api/tasks/claim` — body `{ taskId?, type?, filters: { strict: {...}, lenient: {...} } }`. Atomic selection+claim; 200 with the claimed task snapshot; 404-equivalent typed response when nothing matches (distinct code the CLI maps to its "no work" non-zero exit).
- `POST /api/tasks/:id/ask` — `{ question, context? }`; registers the ask (idempotent for the same question) and returns 202 immediately with `{ taskId }`. Blocking happens on `wait`, so a CLI whose ask call is interrupted after registration loses nothing.
- `GET /api/tasks/:id/wait?timeoutMs=` — long-poll: 200 `{ answer }` when answered (including already-answered), 204 on timeout (client re-polls), 410 if the task completed while waiting.
- `POST /api/tasks/:id/answer` — `{ answer }`; 409 if no open ask.
- `POST /api/tasks/:id/success` / `POST /api/tasks/:id/fail` — `{ data? }`; 404 unknown, 409 already terminal, 400 + zod issues on outcome-schema validation failure (task unchanged), 200 on the atomic two-event append. Response includes `{ orphaned: boolean }` when the task's pipeline is no longer live (issue 10), so the CLI can print the flag while still exiting 0.
- Long-poll hygiene: server-side timeout below any proxy/tool timeout (default ~25s), waiters cleaned up on client disconnect.

## Out of scope

CLI commands (issues 14–15); checkpoint upload params on claim/success (issue 16 extends these endpoints).

## Acceptance criteria

Integration tests through real HTTP:
- Dispatch (in-process) → claim over HTTP → ask → wait (long-poll from a second connection) → answer → wait resolves → success: the full lifecycle, asserting each status code.
- Two parallel claim requests for one pending task: one wins, one gets the no-work response.
- Wait timeout returns 204 and a subsequent wait picks up a late answer.
- Success with bad data → 400 + issues; retry with fixed data → 200; second success → 409.
- Success for a task whose pipelineId is abandoned reports `orphaned: true`.

## Depends on

Issues 9, 10, 11.
