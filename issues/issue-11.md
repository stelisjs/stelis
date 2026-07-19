# Issue 11 — HTTP server core: emit endpoint + SSE firehose

## Goal

The server skeleton on `node:http`: generic validated emit, the SSE event firehose (history + live), and pipeline snapshots.

## Context

plan.md §13 (HTTP API v0), §11 (read path: SSE firehose from position 0 then live; write path: generic registry-validated emit, source-tagged, no auth in v0 — localhost tool).

## Scope / Deliverables

- Minimal router over `node:http` (method + path pattern → handler, JSON body helper, error → status mapping). No framework — keep it a small internal module; Vite middleware (issue 20) runs on separate per-UI servers, so no interop constraint here.
- `POST /api/events` — body `{ type, payload, source? }`:
  - Type must be in the registry and **must not** be in the `orchid.*` namespace (system events are never accepted over generic emit — agents/UIs must not fake lifecycle transitions).
  - Payload validated; 400 with zod issues on failure.
  - Appended with `source` defaulted from body (`"ui:issues"`) or `"http"`.
- `GET /api/events/stream` — SSE:
  - Streams history from position 0 (or `?from=<position>`) then live, via `EventLog.readThenLive` — no gaps/duplicates.
  - Each SSE message: full envelope JSON, `id:` = global position (so `Last-Event-ID` reconnects resume via `from`).
  - Heartbeat comments every ~15s; client disconnect aborts the iterator.
- `GET /api/pipelines` — JSON snapshot from the pipeline router (issue 10): instances with status/stateValue/orphaned outcomes. (Machine state is in-memory, not in the log, so the dashboard fetches this rather than folding it.)
- `GET /api/health` — `{ ok, version }`.
- Server factory `createOrchidServer({ config, log, taskService, pipelineRouter, ... })` returning `{ listen, close }` — used by `orchid start` (issue 13) and spun up in-process by tests.

## Out of scope

Task endpoints (issue 12); checkpoint upload/statics (issue 16); UI serving (issue 20); auth (out of scope for v0).

## Acceptance criteria

Integration tests (real Postgres, server on an ephemeral port, plain `fetch`):
- Emit a registered event → 200, it lands in the store with the right source; unknown type → 400; invalid payload → 400 with zod issues; `orchid.TaskSucceeded` via emit → 400.
- SSE client receives history then a live event appended after connect, in order, without duplicates; reconnect with `Last-Event-ID` resumes after the given position.
- `/api/pipelines` reflects a spawned instance.

## Depends on

Issues 4, 5, 10.
