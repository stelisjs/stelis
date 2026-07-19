# Issue 19 — React client: `event-orchid/react` (`useProjection`, `useOrchid`)

## Goal

The browser read/write primitives every UI (including the dashboard) is built on: fold the SSE firehose client-side, emit validated events back.

## Context

plan.md §11 (read path: client-side projection over SSE; write path: generic emit, source-tagged).

## Scope / Deliverables

- New export `event-orchid/react`, **shipped as TypeScript source** (consumed through Vite, which compiles it; add `react` as an optional peer dependency). Exports map + `files` updated.
- `<OrchidProvider url?>` — context carrying the server base URL; default `import.meta.env.VITE_ORCHID_URL ?? "http://localhost:1234"`.
- `useProjection(reducer, initialState)`:
  - Opens one shared `EventSource` to `/api/events/stream` per provider (multiple hooks share the connection and each folds independently).
  - Folds every enveloped event through the pure reducer (`(state, envelopedEvent) => state`); batches rapid history events (flush on animation frame / microtask) so initial replay doesn't render thousands of times.
  - Exposes replay status: `{ state, catchingUp }` or equivalent — UIs can show a loading state until history is consumed (server marks catch-up, e.g. an SSE comment/event when switching to live; add that marker to issue 11's endpoint if not present).
  - Reconnects with `Last-Event-ID` resume; events already folded are not re-folded (dedup by position).
- `useOrchid()` → `{ emit }`: `emit(pendingEvent, { source? })` POSTs `/api/events` with `source` defaulting to `"ui:<app-name>"` (app name from provider prop); rejects with server zod issues on 400.
- Works with event defs imported directly from user code (`HumanRespondedToAgent.create(...)`) — the browser bundle only pulls `event()`/zod, not `pg` (verify the import graph keeps server-only deps out; split entrypoints if needed).

## Out of scope

Serving UIs (issue 20); dashboard (issue 21); SSR (out of scope for v0).

## Acceptance criteria

- Unit tests (vitest + jsdom/happy-dom, mocked `EventSource`/`fetch`): reducer folding order, history batching (one render for N history events), reconnect dedup, `emit` success and 400-issue propagation.
- A minimal fixture React app (used again by issue 20's tests) renders a list from `useProjection` against a real server in an integration test (playwright optional — a jsdom-driven `EventSource` against the live server is acceptable).
- Importing `event-orchid/react` in a Vite build does not pull `pg`/`node:*` modules (bundle check).

## Depends on

Issues 2, 11.
