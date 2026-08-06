# Pipelines die on restart; task state is a fold over the log

In-flight pipeline instances are abandoned when `orchid start` restarts (flagged on the
dashboard, re-triggered by humans). Task state, by contrast, survives every restart —
not via a tasks table, but because task lifecycle transitions are themselves events
(`orchid.*` namespace) in the log, and the task board is a fold over them.

The asymmetry is deliberate: pipeline actors are cheap to re-trigger, but agent sessions
are *external processes that outlive the server* — a restart must not invalidate work an
agent is still doing, so its late `orchid success` lands (as an orphaned outcome if its
pipeline died).

## Considered Options

- xstate snapshot persistence per transition — rejected for v0 as machinery ahead of need.
- Replay-based actor recovery (re-feed events with actions suppressed) — rejected as
  awkward in xstate and brittle against machine changes; the lifecycle events in the log
  keep this door open.
- A mutable `tasks` table — rejected as a second source of truth beside the log.
