# Handlers and workflows are the reaction model

`definePipeline` (an xstate machine plus a trigger) and `sessionConfig` (a task type
handed to an auto-spawned PTY) are removed. A handler is one decision with no instance; a
workflow is steps with an instance worth watching. Both spawn work through `execute` or
dispatch it through `tasks`, and both are enough: a pipeline was the heavyweight answer to
a command, and a task session duplicated what a workflow step already is — a run on the
board with a terminal, a log and `reopen`. What a session had that a step lacked, a
concurrency cap, moves onto the workflow as `maxConcurrent`.

A handler's `trigger` can be an event as well as a command. `on Tick, dispatch a note`
needs a form with no instance and serialised runs, the way a command handler already had,
and several handlers may react to one event where a command still takes exactly one: a
command is a request to somebody in particular, an event is a fact anybody may act on. An
event-triggered handler that throws records nothing, since there is no sender to answer;
a command handler's throw still answers with `stelis.CommandRejected` as before.

`maxConcurrent` on `defineWorkflow` caps instances in flight; further triggers queue in
memory, in log order, and show as `queued`. A restart drops the queue the way it abandons
a running instance, since nothing about a queued trigger is on the log until it spawns.
This ships instead of a pipeline's own concurrency story, and is why the template's minute
tick does not spawn an agent per minute.

Nothing here keeps compatibility with an existing log: `pipelineId` becomes `workflowId`
on the envelope and everywhere it was threaded through, since the field always meant "the
instance this belongs to" and a workflow is now the only kind there is.
`stelis.TaskReleased` goes with the session host that emitted it: a task has no claim to
release once nothing but the host that dispatched it ever holds one, and an interrupted
step or cron run fails rather than releasing.

## Considered options

- Keeping pipelines beside workflows, for the state-machine cases a handler or workflow
  handles awkwardly. Rejected: two ways to answer a trigger is two things to teach and
  maintain, and nothing a pipeline did could not be written as a workflow's plain awaits.
- Keeping `sessionConfig` for a human-named agent command, workflows only for steps
  written inline. Rejected: the distinction was cosmetic. Both dispatch a PTY-hosted
  command against a task's claim; a workflow step's `execute` covers the same ground with
  one fewer moving part on the board.
- A human step (`execute` with a prompt and no command) to also retire `task()`. Deferred:
  a task worked by a human or an unattended worker is unrelated to which reaction model
  triggered it, and is its own decision.

## Consequences

A fresh `stelis create` project has no `pipelines/`, `tasks/` or `sessionConfig`; the
template's tick starts a workflow instance, at most one at a time, and the note UI shows
the step's terminal and reopen the way it showed a session's. The dashboard has no
pipelines tab, and a run row has no pipeline column: `GET /api/workflows` is the one
instance snapshot, and `GET /api/runs` (was `GET /api/sessions`) lists every run with a
terminal, cron scripts and workflow steps alike, since a run's terminal was never
session-specific machinery to begin with.
