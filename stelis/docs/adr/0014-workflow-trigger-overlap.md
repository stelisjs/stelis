# Workflow trigger overlap

Status: accepted

## Context

A long-running Discord listener must reconnect when its settings change. A second
trigger queued behind that listener cannot run until the listener stops. Running
both instances concurrently would leave two connections open.

## Decision

A workflow accepts a single trigger or an array of event, command, and cron
triggers. They share one concurrency policy, declared as
`concurrency: { limit, onOverlap }`. This replaces `maxConcurrent` from ADR 0009.
The default limit is one and the default overlap policy is `queue`.

At capacity, `ignore` drops the new trigger without creating an instance. `restart`
requires a limit of one: signal the current instance to abort, await its handler's
completion and cleanup, then run the latest pending trigger. Intermediate pending
triggers are cancelled. Shutdown prevents pending replacements from starting.

Cancellation is cooperative. A handler that ignores its abort signal prevents its
replacement from starting. Stelis does not detach the old handler and allow a new
one to overlap its resource ownership.

`stelis.WorkflowCancelled` records an instance aborted by `restart`, so replay and
callers can distinguish it from failures and instances abandoned by a process restart.
Ignored and superseded triggers never ran, so they get no workflow id in the log: a
busy cron or event trigger would otherwise grow the log and the boot replay with every
trigger turned away. A command trigger is still refused with `stelis.CommandRejected`.
Command callers receive rejection if the instance has appended nothing, or failure
if it has already performed work.

## Consequences

The Discord listener uses `[Started, SettingsChanged]` and the restart policy.
Saving a token starts or reconnects it without restarting Stelis.

Command ownership validation checks every trigger. A workflow exposed as a bot or
MCP tool still needs exactly one command trigger to identify its input schema.
Multiple cron schedules retain separate timers and share the workflow's capacity.
