# Tasks are external work items, not in-process handlers

`task()` declares a contract only — input schema, outcome events, and the prompt a claim
hands its worker. There is no
`run()` body: an external process (typically a manually launched agent session)
claims the task and completes it through the CLI (`orchid ask/success/fail` → HTTP).
Asks are blocking: the session waits for the human answer and continues in place
(resumable via `orchid wait`), rather than terminating and being re-dispatched with
accumulated clarifications.

This shapes the whole product: orchid schedules nothing in v0 (no `maxWorkers`, no
auto-spawn — the human is the scheduler), and anything that can speak HTTP can be a
worker.

## Considered Options

- In-process `run()` handlers under a concurrency semaphore — rejected: it erases the
  CLI-driven human-in-the-loop interaction that is the point of the tool.
- Auto-spawned headless agent subprocesses — deferred: subprocess lifecycle, auth, and
  runaway control are not v0 problems.
- End-and-redispatch ask semantics (fresh task per answer, clarifications replayed into
  the prompt) — rejected: the agent loses its working context and the human must
  relaunch a session per answer.

## Consequences

The CLI is agent-reachable surface: every command must be safe for an LLM to see and
misuse. This is why there is no generic `orchid emit` command (UIs get a generic
schema-validated emit endpoint; agents do not).
