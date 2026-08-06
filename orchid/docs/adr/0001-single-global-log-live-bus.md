# Single global log; delivery is a live in-memory bus

Orchid stores all events in one globally ordered append-only log (Postgres) with
correlation carried in envelope metadata — no per-entity streams, no stream versioning.
Delivery to running participants is a live, in-memory bus only: the log is history that
participants replay at boot (replay-then-live), never a checkpointed delivery mechanism.

## Considered Options

- Per-entity streams with optimistic concurrency — classical ES, rejected as routing
  ceremony the design doesn't need (a `stream_id` column is kept for a later change of mind).
- Checkpointed catch-up subscriptions (durable per-consumer positions, at-least-once) —
  rejected for v0 in favor of radical simplicity; consumers are rebuilt by full replay instead.
- Postgres outbox/queue tables — rejected as multi-process machinery in a single-process tool.

## Consequences

Nothing in flight survives the process except what can be re-derived from the log.
Anyone expecting durable subscriptions should read ADR-0002 for how task/pipeline
state handles this.
