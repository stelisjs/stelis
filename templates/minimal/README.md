# {{name}}

A [stelis](https://www.npmjs.com/package/stelisjs) project: a cron script for a
clock, a command handler, two workflows, and a small UI that can also drive the loop by
hand. Nothing external is needed beyond Postgres and Node >= 24.

## Run it

```
pnpm install
docker compose up -d      # postgres, for the event log
pnpm stelis start
```

```
stelis server    http://localhost:1234    (api + sse firehose + mcp)
dashboard        http://localhost:1235
notes            http://localhost:1236
crons            tick (* * * * *)
workflows        noteOnTick, summarizeNotes
handlers         RequestTick
```

## The loop

1. Once a minute the `tick` cron entry runs `scripts/tick.ts`, which emits a `Tick`
   numbered from the log's own history. Each execution is itself a run on the dashboard,
   with the script's terminal in its row and its exit code as its outcome. The `notes`
   UI's Tick button sends a `RequestTick` command instead, and the handler in
   `handlers/tickOnRequest.ts` numbers and emits the tick; delete the `crons` entry in
   `config.ts` to drive the loop from the button alone.
2. Each `Tick` spawns a `noteOnTick` workflow instance, `maxConcurrent: 1` so a second
   tick never spawns a second agent while the last one is still writing. Its one
   `execute` step runs `claude --model sonnet --session-id <task-id> '<the step's prompt>'
   --mcp-config .mcp.json --strict-mcp-config --allowedTools
   "Read,Edit,Write,mcp__stelis" --permission-mode dontAsk` in a PTY of its own. The MCP
   configuration points Claude at this project's `/mcp` endpoint through the injected
   `STELIS_URL`. Expand the step's row on the dashboard's tasks tab to watch that
   terminal, or open the same one from the note it belongs to in the `notes` UI, where
   the terminal button puts it in a popup.
3. The prompt tells the agent to inspect the run with `stelis_get_task`, do the work, and
   finish with `stelis_success` data matching `{"line": "…"}`. The instance emits
   `NoteAppended` and finishes. The dashboard and the `notes` UI both show it, each being
   a fold over the same log.

## Writing to the log

Two verbs. `send` issues a command, a request for exactly one handler to decide and act:
the UI's button sends `RequestTick`, and the handler reads the log with `fold` and emits
the numbered `Tick`. That keeps the decision in one place, whatever fold the browser
happens to hold. `send(cmd, { await: true })` resolves with what the handler did, its
`status`, the envelopes it `caused` or the `reason` it refused with, so a UI can show a
refusal.

`emit` appends an event, and is for a participant that is itself the source of the fact:
`scripts/tick.ts` is the clock, so it emits the tick. Set `emitFromUi: false` in
`config.ts` and the server refuses emits from a browser altogether.

## Workflows

Both `workflows/noteOnTick.ts` and `workflows/summarizeNotes.ts` are the same idea as
plain code: an async handler per trigger, each `await execute(...)` spawning a shell
command as a run of its own. `noteOnTick` reacts to the `Tick` event; `summarizeNotes`
reacts to the `SummarizeNotes` command from `commands/commands.ts`. A command is a
request for exactly one handler to act, recorded in the log beside the events it causes;
an event is a fact any number of readers fold. A step without a `result` schema succeeds
or fails on its exit code; one with a schema spawns a Claude session that inspects the
run and calls `stelis_success` through MCP with matching data such as
`{"summary": "…"}`. The await resolves with that data. Trigger `summarizeNotes` by hand:

```
curl -X POST http://localhost:1234/api/commands \
  -H 'content-type: application/json' -d '{"type": "SummarizeNotes", "payload": {}}'
```

Steps appear on the dashboard's tasks tab under `stelis.workflow.step`, terminal and all.
Both workflows' Claude steps also declare a `reopen` (`claude --model sonnet --resume`
against the session id the step's own `command` assigned), including the same MCP
configuration and allowlist. A finished step therefore offers a reopen button on its run
to pick the conversation back up by hand. The session is interactive: its terminal takes typing
wherever it is shown, and `--permission-mode dontAsk` keeps the allowlisted tools running
when nobody is there to answer a prompt. The reopen button is on the dashboard, and in
the `notes` popup once that step has exited.

When an agent needs a decision, it calls `stelis_ask`, keeps the returned Ask ID, and
calls `stelis_wait` until the answer arrives. The human answers from the dashboard or
with `stelis answer`; the agent then continues with `data.answers`. Ask and Outcome
records stay in the event log, so a resumed session can inspect the parent run and
recover the same Ask instead of creating another one.

Instances live only in memory: a restart abandons one mid-await and the dashboard flags
it, while every finished step stays on the log.

## Layout

```
config.ts             what this project declares to stelis
events/events.ts      the event registry: nothing outside it can be appended
commands/commands.ts  the command registry: each one a request for exactly one handler
handlers/             one decision and its emit per command or event
workflows/            imperative handlers whose awaited steps are runs
scripts/tick.ts       the clock: a cron script emitting one Tick per run
ui/notes/             a React app: fold the log, send commands, watch a step's terminal
.mcp.json             Claude's HTTP connection to this server's `/mcp` endpoint
.claude/              Stelis MCP tools and `pnpm test` pre-approved
```

The dashboard is a UI like any other. Delete its `ui` entry in `config.ts` to run
without it.

## Reading the code

- `handlers/tickOnRequest.ts`: `fold` reads the server's own log, narrowed to `Tick`, so
  the next number is decided where the log is rather than in a browser. A throw before
  the `emit` would answer the command with `stelis.CommandRejected`.
- `workflows/noteOnTick.ts`: `maxConcurrent: 1` caps the instances in flight, so a tick
  landing mid-note queues instead of spawning a second agent. `execute`'s `result` shape
  types the await, so `noted.line` is a string the completion gate already validated.
- `workflows/summarizeNotes.ts`: `execute`'s `result` shape types the await, so
  `summarized.summary` is a string the completion gate already validated. `command` is a
  function of the step's task id, which is how the id reaches the prompt and its MCP
  calls.
- `scripts/tick.ts`: the tick number comes from the log's own history, because a script that
  exits after every run keeps no count of its own. `readEvents` and `emit` find the server
  themselves (`STELIS_URL`, else this project's `port`) and type both sides against the
  `Tick` definition, so the script names no url and parses no JSON.
- `ui/notes/projection.ts`: the fold ties a task to its tick through the dispatch's
  `correlationId`. A `Tick` starts the story and everything descending from it carries it.
  The guards around `TaskSucceeded` exist because an Ask raised while working a note
  completes against the same story too. It is a pure function of the log, which is
  what lets `ui/notes/tests/projection.test.ts` hand it events and assert on the state.
  `pnpm test` runs it, and needs neither the server nor a browser.
- `ui/notes/App.tsx`: the projection, rendered, and one write: `send`. A run is not in the
  log, so `useRuns` polls `GET /api/runs`, and a run outlives its task, which is why a
  finished note still has a terminal to read.
- `ui/notes/main.tsx`: under `stelis start` the server URL is injected; standalone
  `vite` reads `VITE_STELIS_URL` (default http://localhost:1234).
