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

One handler per command, enforced when the config loads. `defineWorkflow` and
`definePipeline` take a `CommandDef` as their `trigger` beside an `EventDef`; the loader
refuses a command with two handlers, a command with none, and a command sharing an
event's name, since the routers key their triggers by name alone.

A refusal is a system event. A handler that throws before appending anything, a workflow
handler rejecting or a pipeline's entry action throwing, appends
`stelis.CommandRejected { commandId, command, reason }` with the command's lineage and no
`pipelineId`. With one, the boot replay would record an abandoned instance for every past
refusal. A handler that appended first and failed later is a failed instance as before;
the events it wrote are the answer.

The boundary is `POST /api/commands`, one command per request, validated against the
command registry with the same origin rules as `POST /api/events`. `send` on the script
client and `StelisClient` post there. There is no `stelis send` for agents.

## Considered options

- A table or queue of its own for commands. Rejected: the point is one total order, and
  timestamps stamped in metadata cannot place a command against the event it caused.
- Commands as events under a naming convention (`SummaryRequested`). Rejected: nothing
  then distinguishes a request from a fact. It fans out to every projection, two handlers
  can pick it up, and a handler that dies leaves a request with no answer.
- Calling the handler directly, recording nothing. Rejected: the log is the debugging
  surface, and a request that never reached the log cannot be seen there.
- Turning the task lifecycle into commands (`stelis.TaskDispatched` reads like one).
  Deferred: the board folds it as a fact, and commands at the user-land boundary settle
  first.

## Consequences

The dashboard streams and folds both kinds, so a command appears in the events tab
immediately before what it caused. `stelis events`, `readEvents` and `useProjection` stay
events-only unless told otherwise. A command and an event cannot share a name. `kind` is
on every envelope, so a hand-built one in a test names it.
