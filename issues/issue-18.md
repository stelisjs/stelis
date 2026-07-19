# Issue 18 — Feeders: `defineFeeder`, in-process hosting, standalone runner

## Goal

Feeders bring the outside world onto the bus — hosted by `orchid start`, or the identical file run standalone against the HTTP API (the composability principle's first full proof).

## Context

plan.md §10, §1 (composability principle), workflow.md "feeders".

## Scope / Deliverables

- `defineFeeder({ name, start })` → `FeederDef` (tighten issue-5 placeholder). `start({ emit, events, signal })`:
  - `emit(pendingEvent)` — append with `source: "feeder:<name>"`.
  - `events.read({ types?, fromPosition? })` — history access (async iterator of envelopes) so feeders rebuild seen-sets the event-sourced way.
  - `signal` — aborted on shutdown/restart; feeders must exit their loops on it.
- **In-process hosting** in `orchid start` (fills the issue-13 seam): each config feeder started with a store-backed context; a feeder whose `start` rejects/throws is restarted with exponential backoff (e.g. 1s → 2s → … cap 60s, reset after a healthy period), each crash appending a diagnostic `orchid.FeederCrashed { name, error, restartInMs }` system event (extends issue 7's set). Feeder health snapshot (`running | crashed | restarting`, crash count) exposed for the dashboard via `GET /api/feeders` (extends issue 11's server).
- **Standalone runner** `orchid feeder <path> [--server url]`:
  - Dynamic-imports the feeder file (native TS), expects a `FeederDef` export (default or single named — error if ambiguous).
  - HTTP-backed context, same contract: `emit` → `POST /api/events`; `events.read` → the SSE/history endpoint (`GET /api/events/stream?from=` consumed until history is exhausted — implement history-only fetching cleanly, e.g. stream until caught-up marker or use `from` + a non-live JSON mode `GET /api/events?from&types` added here to the server).
  - SIGINT aborts the signal, clean exit. Crash of a standalone feeder = process exit non-zero (the shell/supervisor is the restart policy there).

## Out of scope

The `githubWatcher` (dev-workflow template, issue 23); UI serving (issue 20).

## Acceptance criteria

- Unit tests: backoff sequence and `FeederCrashed` events for a feeder that throws N times then behaves; abort signal stops a well-behaved feeder promptly.
- Integration: a counting feeder (reads its own past `Tick`s, then emits one more) hosted in-process produces the right next value after a server restart — dedup/state rebuilt from history.
- Integration: the same feeder file run via `orchid feeder --server` against a live server behaves identically (event lands with `source: "feeder:<name>"`), proving the contract is transport-agnostic.

## Depends on

Issues 4, 5, 11, 13.
