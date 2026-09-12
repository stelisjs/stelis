# Workflows are imperative handlers whose steps are runs of one reserved task type

> Agent interface guidance is updated by [ADR 0012](./0012-agents-use-mcp-scripts-keep-the-cli.md).
> Agents use MCP; scripts and humans retain the CLI without standalone `ask` or `wait`.

A `workflows` entry is `defineWorkflow({ name, trigger, handler })`: an async handler
spawned per trigger event. Each `execute({ command, cwd?, result? })` in it is a whole run
of the reserved `stelis.workflow.step` task: the host appends the dispatch, claims under
`step:<taskId>`, spawns the command in a PTY, and the await resolves with the outcome.
Everything downstream works unchanged, being keyed by task id and folding the same
lifecycle events: the task board, the runs tab, the terminal, the recorded task log.

A step has two shapes. Without `result` it is host-driven like a cron run: exit 0
succeeds with `{ exitCode }`, anything else fails. With a `result` zod shape the process
reports `stelis success --data` itself, validated against that shape by the same
completion gate every task goes through, so a mismatch appends
`stelis.TaskCompletionRejected` and the CLI prints the issues for the agent to correct.
That per-step schema is held in memory for as long as the run is open and consulted ahead
of the task type's own; the type's outcome events are loose, so a report landing after the
schema is gone is still accepted. Exiting without reporting fails the step.

Instances re-affirm ADR 0009: memory-only, abandoned at boot replay, late outcomes
orphaned. An `await`ing continuation is no more recoverable than any other in-memory
handler state. Since every step is already a durable dispatch/outcome pair with lineage,
replaying a handler with completed steps served from history stays the open door ADR 0009
left.

The instance id travels in the envelope's `workflowId` field, so outcome stamping, the
fold and the orphan check work unmodified. The origin, `workflow:<name>`, is how the
router tells its own ids apart from a foreign one on the same field.

## Considered options

- Compiling a handler to a state machine. Rejected: an async function's conditionals,
  loops and try/catch do not compile to states; the handler *is* the machine, held on the
  JS heap.
- A task type per step or per workflow, declared in config. Rejected: steps are ad-hoc by
  design, the command being written inline, and a declared contract per step brings back
  the ceremony a workflow exists to avoid.
- Temporal-style deterministic replay. Deferred, not rejected: it needs stable step
  identity and versioning discipline nothing needs yet, and abandoning keeps one story for
  what a restart does.
- Reusing a task-session host for the spawn. Rejected for the cron reason: its invariants
  were board-driven, and a step's command comes from the handler's closure rather than a
  task-type rule.

## Consequences

Steps appear on the board under one reserved type, so dashboards see runs without the
config declaring any; a step's input records `{ workflow, command, cwd }`. `ctx.tasks` and
`ctx.emit` stamp `workflow:<name>` and the instance id, so a workflow's story folds the way
any other lineage-bound append's does, and the emit endpoints refuse a `workflow:` origin.
Every append of an instance shares the trigger as its causation, coarser than per-delivery
causation would be, because no events are delivered into a handler mid-flight. An
interrupted step is failed, never released: nothing ever claims a step but the host that
dispatched it.
