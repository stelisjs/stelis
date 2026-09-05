# Commands share the log with events

A `commands` entry in config is `command(name, schema)`, the sibling of `event()`. A
command is a request for exactly one handler to act; an event is a fact any number of
readers fold. Both are appended to the same Postgres table and share its
`global_position`, told apart by a `kind` column. A command is written before it is
routed, so the log holds the request even when its handler dies, and every event the
handler appends names the command as its causation: the routers already seed an
instance's lineage from the envelope that triggered it.

Reads default to events. `EventLog.read`, `readThenLive`, `GET /api/events`, the SSE
stream, `readEvents` and `useProjection` all take `kinds` and, absent one, deliver
`["event"]`, so a projection never meets a command unless it asks. The routers ask for
both kinds, on the boot replay as well as the live tail: the replay's high-water mark is
where the tail starts, and a command at the tip of history would otherwise be re-routed,
and its handler re-spawned, on every restart.

One handler per command, enforced when the config loads. `defineHandler` and
`defineWorkflow` both take a `CommandDef` or an `EventDef` as their `trigger`. The loader
refuses a command with two handlers, a command with none, and a command sharing an event's
name, since the router keys triggers by name: any number of handlers for an event, exactly
one handler or workflow for a command.

A handler is the light form: `defineHandler({ trigger, handler })`, with no name, no steps
and no instance. The workflow router runs it under the origin `handler:<trigger>` with the
command's lineage and no `workflowId`, so the dashboard lists nothing and the boot replay
records nothing. Runs of one handler are chained in log order, so a fold-then-emit
decision is not raced by the next command of the same type; workflows, whose steps run
long, are not. Its context is `fold`, `emit`, `tasks` and `signal`. `fold(reducer,
initial, { types?, kinds? })` reads the server's own log through `EventLog.read` and is on a
workflow's context too, so a decision is made on the same fold the UI displays, with no
HTTP call from the process to itself.

A refusal is a system event. A command handler that throws before appending anything, or a
workflow handler rejecting, appends `stelis.CommandRejected { commandId, command, reason }`
with the command's lineage and no `workflowId`. With one, the boot replay would record an
abandoned instance for every past refusal. A handler that appended first and failed later
is a failed instance as before; the events it wrote are the answer. An event-triggered
handler that throws appends nothing at all: there is no sender to answer.

The boundary is `POST /api/commands`, one command per request, validated against the
command registry with the same origin rules as `POST /api/events`. `send` on the script
client and `StelisClient` post there. There is no `stelis send` for agents.

`send` resolves at append by default. `?await=1`, `send(cmd, { await: true })` on both
clients, holds the request until the handler has returned or refused and answers
`{ command, status, caused, reason? }`: `done`, `rejected` with nothing appended, `failed`
after appending, or `pending`. The workflow router keeps the last hundred settled commands,
so an answer that lands before the wait is registered is not lost. The wait is capped by
`timeoutMs`, 25 seconds at most, and answers `202 pending` only once it runs out.

`emitFromUi: false` in config makes `POST /api/events` refuse a request carrying a browser
`Origin`, naming `send` in the refusal. Off by default: a UI can be the source of a fact.

## Considered options

- A table or queue of its own for commands. Rejected: the point is one total order, and
  timestamps stamped in metadata cannot place a command against the event it caused.
- Commands as events under a naming convention (`SummaryRequested`). Rejected: nothing
  then distinguishes a request from a fact. It fans out to every projection, two handlers
  can pick it up, and a handler that dies leaves a request with no answer.
- Calling the handler directly, recording nothing. Rejected: the log is the debugging
  surface, and a request that never reached the log cannot be seen there.
- `send` resolving at append only. Rejected as the sole form: a refusal then lands in the
  log where the sender is not looking, and a UI can only watch its projection not change.
- A handler as a `defineWorkflow` with `name` and `execute` optional. Rejected: a form
  that lists instances on the dashboard and reserves an origin is the wrong weight for one
  decision, and the shape a reader copies should say so.
- Turning the task lifecycle into commands (`stelis.TaskDispatched` reads like one).
  Deferred: the board folds it as a fact, and commands at the user-land boundary settle
  first.

## Consequences

The contract reads fold the log, send commands; `emit` is for the source of a fact. The
`minimal` template's UI has one write, a `send`, and `useStelis()` returns `send` first.
Most commands need no workflow: a handler with `fold` and `emit` costs about what an event
does. The dashboard streams and folds both kinds, so a command appears in the events tab
immediately before what it caused. `stelis events`, `readEvents` and `useProjection` stay
events-only unless told otherwise. A command and an event cannot share a name. `kind` is
on every envelope, so a hand-built one in a test names it.
