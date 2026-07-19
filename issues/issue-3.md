# Issue 3 — Postgres event store

## Goal

A minimal append-only Postgres event store with auto-created schema — no framework dependency, no migrations tooling.

## Context

plan.md §4. Single global log; the `stream_id` column exists but is defaulted in v0.

## Scope / Deliverables

- `EventStore` class over `pg.Pool`:
  - `ensureSchema()` — creates the `events` table if missing:
    `global_position bigserial primary key, stream_id text not null default '$all', type text not null, payload jsonb not null, metadata jsonb not null, created_at timestamptz not null default now()`.
  - `append(rows: NewEventRow[])` — inserts one or more rows **in a single transaction**, preserving argument order, returning the assigned global positions. Atomic multi-append is required by the task completion sequence (plan §7 step 3).
  - `read({ fromPosition?, types? })` — async iterator over stored rows in `global_position` order, batched internally (e.g. `LIMIT` pages), optionally filtered by `type IN (...)`, starting after `fromPosition` (default: from 0).
  - `close()`.
- Row ↔ envelope mapping stays out of this layer (issue 4); the store deals in `{type, payload, metadata}` rows.

## Out of scope

Envelope stamping, live delivery, subscriptions (issue 4); per-entity streams; consumer checkpoints.

## Acceptance criteria

Integration tests against real Postgres (`docker compose up -d`), each test using a fresh schema/table:
- `ensureSchema()` is idempotent (safe to call twice).
- Multi-row `append` assigns contiguous positions in argument order; a failing row (e.g. injected constraint violation) rolls back the whole batch.
- `read` returns all rows in order; respects `fromPosition` and `types` filters; iterates correctly across batch boundaries (insert > batch size rows).

## Depends on

Issue 1.
