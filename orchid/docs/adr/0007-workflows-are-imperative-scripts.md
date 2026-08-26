# Workflows are imperative handlers whose steps are runs of one reserved task type

A `workflows` entry is `defineWorkflow({ name, trigger, handler })`: an async handler
spawned per trigger event, beside `pipelines` rather than inside it. Each
`execute({ command, cwd?, result? })` in it is a whole run of the reserved
`orchid.workflow.step` task: the host appends the dispatch, claims under `step:<taskId>`,
spawns the command in a PTY, and the await resolves with the outcome. Everything
downstream works unchanged, being keyed by task id and folding the same lifecycle events:
the task board, the runs tab, the terminal, the recorded task log.

A step has two shapes. Without `result` it is host-driven like a cron run: exit 0
succeeds with `{ exitCode }`, anything else fails. With a `result` zod shape the process
reports `orchid success --data` itself, validated against that shape by the same
completion gate every task goes through, so a mismatch appends
`orchid.TaskCompletionRejected` and the CLI prints the issues for the agent to correct.
That per-step schema is held in memory for as long as the run is open and consulted ahead
of the task type's own; the type's outcome events are loose, so a report landing after the
schema is gone is still accepted. Exiting without reporting fails the step, as a task
session's exit does.

Instances re-affirm ADR 0002: memory-only, abandoned at boot replay, late outcomes
orphaned. An `await`ing continuation is no more recoverable than an xstate actor's state.
Since every step is already a durable dispatch/outcome pair with lineage, replaying a
handler with completed steps served from history stays the open door ADR 0002 left.

The instance id travels in the envelope's `pipelineId` field, so outcome stamping, the
fold and the orphan check work unmodified. Origin prefix tells the owner apart,
`workflow:<name>` beside `pipeline:<name>`, and each router skips ids it first sees under
the other's: the first event carrying an id always bears the owning origin.

## Considered options

- Sugar over `definePipeline`, compiling a handler to a machine. Rejected: an async
  function's conditionals, loops and try/catch do not compile to states; the handler *is*
  the machine, held on the JS heap.
- A task type per step or per workflow, declared in config. Rejected: steps are ad-hoc by
  design, the command being written inline, and a declared contract per step is the
  pipeline model back again.
- Temporal-style deterministic replay. Deferred, not rejected: it needs stable step
  identity and versioning discipline nothing needs yet, and abandoning keeps one story for
  what a restart does.
- Reusing `SessionHost` for the spawn. Rejected for the cron reason: its invariants are
  board-driven, and a step's command comes from the handler's closure rather than a
  task-type rule.

## Consequences

Steps appear on the board under one reserved type, so dashboards see runs without the
config declaring any; a step's input records `{ workflow, command, cwd }`. `ctx.tasks` and
`ctx.emit` stamp `workflow:<name>` and the instance id, so a workflow's story folds like a
pipeline's, and the emit endpoints refuse `workflow:` origins as they refuse `pipeline:`
ones. Every append of an instance shares the trigger as its causation, coarser than a
pipeline's per-delivery causation because no events are delivered into a handler. An
interrupted step is failed, never released: nothing ever claims a step but the host that
dispatched it.
