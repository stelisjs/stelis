# Tasks are external work items, not in-process handlers

> Agent interface guidance is updated by [ADR 0012](./0012-agents-use-mcp-scripts-keep-the-cli.md).
> Agents use MCP; scripts and humans retain the CLI without standalone `ask` or `wait`.

> The "no auto-spawn" half below, and the deferred option it names, is superseded by
> [ADR 0009](./0009-handlers-and-workflows-are-the-reaction-model.md): a workflow step
> auto-spawns a command per `execute`. The claim-and-complete model this ADR establishes
> is unchanged.

`task()` declares a contract only: input schema, outcome events, and the prompt a claim
hands its worker. There is no `run()` body. An external process, typically a manually
launched agent session, claims the task and completes it through the CLI, where
`stelis ask/success/fail` become HTTP calls. Asks are blocking: the session waits for the
human answer and continues in place, resumable via `stelis wait`, rather than terminating
and being re-dispatched with accumulated clarifications.

This shapes the whole product. Stelis schedules nothing in v0: no `maxWorkers`, no
auto-spawn, because the human is the scheduler. Anything that can speak HTTP can be a
worker.

## Considered options

- In-process `run()` handlers under a concurrency semaphore. Rejected: it erases the
  CLI-driven human-in-the-loop interaction that is the point of the tool.
- Auto-spawned headless agent subprocesses. Deferred: subprocess lifecycle, auth, and
  runaway control are not v0 problems.
- End-and-redispatch ask semantics, a fresh task per answer with clarifications replayed
  into the prompt. Rejected: the agent loses its working context and the human must
  relaunch a session per answer.

## Consequences

An agent can reach every CLI command, so every command must be safe for an LLM to see and
misuse. This is why there is no generic `stelis emit` command: UIs get a generic
schema-validated emit endpoint, agents do not.
