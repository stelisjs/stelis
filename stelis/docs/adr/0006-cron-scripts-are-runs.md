# Cron scripts are runs of a scheduled task type, not a parallel concept

Superseded by [Cron triggers start workflows](0013-cron-triggers-start-workflows.md).

A `crons` config entry is `{ cron, script, cwd? }`, keyed by a task type, and it makes
stelis dispatch on its own clock: each matching minute appends `stelis.TaskDispatched` with a
fresh task id, claims it under `cron:<taskId>`, spawns `node <script>` in a PTY, and
reports the outcome from the exit code (`stelis.TaskSucceeded` on 0, `stelis.TaskFailed`
otherwise, `{ exitCode }` as the data). Everything downstream works unchanged, because it
is all keyed by task id and folds the same lifecycle events: the task board fold, the runs
tab, the xterm terminal, the recorded task log.

The declared type is a degenerate task: no `task()` definition, no input schema, no
prompt, no user outcome events. The whole lifecycle is host-recorded, so the script needs
no stelis awareness at all. The CLI-and-claim ceremony exists for agents deciding what to
report, and a script's report is its exit code.

Two rules keep the model simple: a tick landing while the entry's previous run is open is
skipped, never queued (a schedule names moments, not a backlog); and an interrupted run
is failed, never released, because releasing would leave it pending forever, since nothing
ever claims a cron run but the tick that dispatched it. Missed minutes while stelis is down
are not backfilled.

This amends ADR 0003's "stelis schedules nothing in v0" the way `sessionConfig` already
did for spawning: the human is no longer the only scheduler, but the contract stays
event-sourced, and a schedule leaves ordinary lifecycle events rather than a new kind of
record.

## Considered options

- A cron dispatcher for declared `tasks`, worked through `sessionConfig` and the CLI.
  Rejected: three config entries and outcome-event declarations to run one script every
  five minutes, and the script must speak the CLI.
- Reusing `SessionHost` for the spawn. Rejected: its invariants are board-driven
  ("one spawn per task id, ever", release-if-stranded back to pending) and wrong for
  runs whose lifecycle the host itself drives end to end.
- Queueing overlapping ticks, dispatching pending and working later. Rejected: a slow script
  would grow an unbounded backlog of identical work; cron semantics are "skip and let
  the next minute try".
- A supervised long-running loop emitting events, a feeder. Rejected: a feeder is a
  process to babysit and its work is invisible on the board; a cron run is bounded,
  observable, and closes itself.

## Consequences

The cron key shares the task-type namespace with `tasks` and may not collide with it or
with any `sessionConfig` type, because a type is worked by one rule. `/api/task-types` includes
cron types, so dashboards count them like any declared task. A run's `claimedBy` prefix
(`cron:` beside `session:`) is what UIs use to label the terminal and find the recorded
log. Signal deaths must not read as success, so a PTY reports them shell-style as
`128 + signal`, which also makes a SIGTERM-killed task session read `exited 143` rather
than `0`.
