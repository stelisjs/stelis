# Pipelines die on restart; task state is a fold over the log

> Superseded by [ADR 0009](./0009-handlers-and-workflows-are-the-reaction-model.md):
> pipelines are removed, and a workflow instance now carries the ephemeral-instance half
> of this decision.

In-flight pipeline instances are abandoned when `stelis start` restarts (flagged on the
dashboard, re-triggered by humans). Task state survives every restart, not via a tasks
table, but because task lifecycle transitions are themselves events in the log under the
`stelis.*` namespace, and the task board is a fold over them.

The asymmetry is deliberate: pipeline actors are cheap to re-trigger, but agent sessions
are _external processes that outlive the server_. A restart must not invalidate work an
agent is still doing, so its late `stelis success` lands, as an orphaned outcome if its
pipeline died.

## Considered options

- xstate snapshot persistence per transition. Rejected for v0 as machinery ahead of need.
- Replay-based actor recovery, re-feeding events with actions suppressed. Rejected as
  awkward in xstate and brittle against machine changes; the lifecycle events in the log
  keep this door open.
- A mutable `tasks` table. Rejected as a second source of truth beside the log.
