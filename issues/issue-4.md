# Issue 4 — Event log: envelope stamping, live bus, replay-then-live

## Goal

The `EventLog` facade that everything else talks to: stamps envelopes on append, fans out live events in-process, and serves history for replay.

## Context

plan.md §4 (delivery: live-only in-memory bus; the Postgres log is history), §5 (envelope fields). workflow.md "events" (all envelope fields stamped automatically — user code never threads them).

## Scope / Deliverables

- `EventLog` wrapping the `EventStore` (issue 3) plus an in-memory emitter:
  - `append(pending: PendingEvent | PendingEvent[], opts?)` — stamps the envelope for each event:
    - `id`: uuid v7 (sortable)
    - `timestamp`: now
    - `source`: from `opts.source` (e.g. `"feeder:githubWatcher"`, `"ui:issues"`, `"cli"`, `"pipeline:finishBranch"`)
    - `causationId`: from `opts.causationId` (id of the message that directly caused this one), else undefined for root events
    - `correlationId`: from `opts.correlationId`, else the event's own `id` (a root event starts its own story)
    - `pipelineId?`, `taskId?`: from opts
    - Within a multi-event append, later events default to `causationId` = previous event's id and inherit `correlationId` (supports the atomic TaskSucceeded → outcome pair, plan §7 step 3), overridable per event.
  - Persists via `EventStore.append` (envelope fields other than type/payload go in the `metadata` jsonb column), then — after commit — fans out to live subscribers in position order.
  - `subscribe(handler)` / unsubscribe — live-only, in-process.
  - `read({ fromPosition?, types? })` — history as enveloped events (async iterator), mapping rows back to envelopes.
  - `readThenLive({ fromPosition?, types?, signal })` — async iterator: full history, then seamless switchover to live events **without gaps or duplicates** (buffer live events during replay, dedup by position). This backs the SSE firehose (issue 11) and feeder history access (issue 18).
- Validation on append: event `type` must exist in the registry and payload must parse (defense in depth — `create()` already validated, but appends can come from HTTP later).

## Out of scope

HTTP/SSE (issue 11); AsyncLocalStorage ambient scope (issue 8) — `opts` is explicit here.

## Acceptance criteria

- Unit tests with a stubbed store: stamping rules above, including the multi-append causation chain and correlation inheritance; registry/payload rejection.
- Integration tests with real Postgres: subscriber receives appended events in order; `readThenLive` delivers history + live with no gap and no duplicate when events are appended mid-replay.

## Depends on

Issues 2, 3.
