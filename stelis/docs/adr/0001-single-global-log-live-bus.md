# Single global log; delivery is a live in-memory bus

Stelis stores all events in one globally ordered append-only log (Postgres) with
correlation carried in envelope metadata. No per-entity streams, no stream versioning.
Delivery to running participants is a live, in-memory bus only: the log is history that
participants replay at boot (replay-then-live), never a checkpointed delivery mechanism.

## Considered options

- Per-entity streams with optimistic concurrency, classical ES. Rejected as routing
  ceremony the design doesn't need; a `stream_id` column is kept for a later change of mind.
- Checkpointed catch-up subscriptions, with durable per-consumer positions and
  at-least-once delivery. Rejected for v0 in favour of simplicity; consumers are rebuilt
  by full replay instead.
- Postgres outbox or queue tables. Rejected as multi-process machinery in a single-process tool.

## Consequences

Nothing in flight survives the process except what can be re-derived from the log.
Anyone expecting durable subscriptions should read ADR-0002 for how task/pipeline
state handles this.
