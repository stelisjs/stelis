# Cron scripts are runs of a scheduled task type, not a parallel concept

A `crons` config entry — `{ cron, script, cwd? }`, keyed by a task type — makes orchid
dispatch on its own clock: each matching minute appends `orchid.TaskDispatched` with a
fresh task id, claims it under `cron:<taskId>`, spawns `node <script>` in a PTY, and
reports the outcome from the exit code (`orchid.TaskSucceeded` on 0, `orchid.TaskFailed`
otherwise, `{ exitCode }` as the data). Everything downstream — the task board fold, the
runs tab, the xterm terminal, the recorded task log — works unchanged, because it is all
keyed by task id and folds the same lifecycle events.

The declared type is a degenerate task: no `task()` definition, no input schema, no
prompt, no user outcome events. The whole lifecycle is host-recorded, so the script needs
no orchid awareness at all — the CLI-and-claim ceremony exists for agents deciding what
to report, and a script's report is its exit code.

Two rules keep the model simple: a tick landing while the entry's previous run is open is
skipped, never queued (a schedule names moments, not a backlog); and an interrupted run
is failed, never released — releasing would leave it pending forever, since nothing ever
claims a cron run but the tick that dispatched it. Missed minutes while orchid is down
are not backfilled.

This amends ADR 0003's "orchid schedules nothing in v0" the way `sessionConfig` already
did for spawning: the human is no longer the only scheduler, but the contract stays
event-sourced — a schedule leaves ordinary lifecycle events, not a new kind of record.

## Considered Options

- A cron dispatcher for declared `tasks`, worked through `sessionConfig` and the CLI —
  rejected: three config entries and outcome-event declarations to run one script every
  five minutes, and the script must speak the CLI.
- Reusing `SessionHost` for the spawn — rejected: its invariants are board-driven
  ("one spawn per task id, ever", release-if-stranded back to pending) and wrong for
  runs whose lifecycle the host itself drives end to end.
- Queueing overlapping ticks (dispatch pending, work later) — rejected: a slow script
  would grow an unbounded backlog of identical work; cron semantics are "skip and let
  the next minute try".
- Restoring the feeder module (a supervised long-running loop emitting events) —
  rejected: a feeder is a process to babysit and its work is invisible on the board;
  a cron run is bounded, observable, and closes itself.

## Consequences

The cron key shares the task-type namespace with `tasks` and may not collide with it or
with any `sessionConfig` type — a type is worked by one rule. `/api/task-types` includes
cron types, so dashboards count them like any declared task. A run's `claimedBy` prefix
(`cron:` beside `session:`) is what UIs use to label the terminal and find the recorded
log. Signal deaths must not read as success, so a PTY reports them shell-style as
`128 + signal` — which also makes a SIGTERM-killed task session read `exited 143` instead
of `0`.
