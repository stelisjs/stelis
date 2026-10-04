# {{name}}

A [stelis](https://www.npmjs.com/package/stelisjs) project: a scheduled workflow for a
clock, a command handler, two other workflows, a bot you chat with about the notes, and a small
UI that can also drive the loop by hand. Nothing external is needed beyond Postgres and
Node >= 24.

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
workflows        tick, noteOnTick, summarizeNotes
handlers         RequestTick
bots             notes
```

## The loop

1. Once a minute, Stelis starts `workflows/tick.ts` through its `cron("* * * * *")`
   trigger. The handler sends `RequestTick`, and `handlers/tickOnRequest.ts` numbers
   and emits a `Tick` from the log's history. The UI's Tick button sends the same
   command. Remove `tick` from `config.workflows` to drive the loop from the button alone.
2. Each `Tick` spawns a `noteOnTick` workflow instance, `concurrency: { limit: 1 }` so a second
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

## The bot

The chat bubble in the corner of the `notes` UI talks to the `notes` bot declared in
`bots/notes.ts`. Type a message and the server appends `stelis.ChatMessageReceived`, then
runs a session: `claude --model sonnet --session-id <task-id> '<prompt>'` with the same
MCP configuration as the workflow steps and `Read,mcp__stelis` as its allowed tools. The
prompt tells the bot when to use `summarizeNotes`. Stelis appends chat instructions and
the session's chat and run IDs; MCP discovery supplies tool descriptions and schemas.
`config.mcp.tools` registers that tool on the main MCP server. `.mcp.json` supplies the
chat and run IDs as headers, so the tool receives only its command input. The session
answers with the `stelis_say` MCP tool, which saves a `stelis.SendBotReply` command;
the reply reaches the chat a moment later. The `claude` process is interactive, so the
dashboard terminal takes keystrokes; when a turn
ends, the Stop hook in `.claude/bot-hooks.json` runs `stelis end-session`, which closes the
session and succeeds the run. If the session has not replied in the chat
within a few seconds, a "Session finished" completion bubble follows. The model is told nothing about ending sessions.
The next message resumes the same conversation with `claude --resume` against the first
session's id, as a new run of its own. Each session is a `stelis.bot.session` run on the
dashboard; the terminal button in the chat header opens the latest one.

Ask for a summary and the bot calls the named MCP tool `summarizeNotes`, which sends the
`SummarizeNotes` command on the session's behalf and returns a workflow ID. The bot reports
that the workflow started. When it finishes, the widget shows its outcome as a system line,
folded from `stelis.WorkflowSucceeded`.

The widget is a fold like the rest of the UI: `ui/notes/chat.ts` picks the bot's latest
API chat out of the log and gathers its messages, its sessions and the outcomes of the
workflows it started. The badge on the bubble counts what arrived while the panel was
closed, and a reload rebuilds the chat from the log rather than from anything the browser
kept. `stelis chat notes` drives the same bot from a terminal.

## Writing to the log

Two verbs. `send` issues a command, a request for exactly one handler to decide and act:
the UI's button sends `RequestTick`, and the handler reads the log with `fold` and emits
the numbered `Tick`. That keeps the decision in one place, whatever fold the browser
happens to hold. `send(cmd, { await: true })` resolves with what the handler did, its
`status`, the envelopes it `caused` or the `reason` it refused with, so a UI can show a
refusal.

`emit` appends an event, and is for a participant that is itself the source of the fact:
`handlers/tickOnRequest.ts` determines the tick number and emits `Tick`. Set `emitFromUi: false` in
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

Instances live only in memory: a restart abandons one mid-await and the dashboard flags
it, while every finished step stays on the log.

## Layout

```
config.ts             what this project declares to stelis
events/events.ts      the event registry: nothing outside it can be appended
commands/commands.ts  the command registry: each one a request for exactly one handler
handlers/             one decision and its emit per command or event
workflows/            imperative handlers whose awaited steps are runs
bots/notes.ts         the bot: state, prompt, CLI commands and tools
workflows/tick.ts     the clock: a scheduled workflow sending RequestTick
ui/notes/             a React app: fold the log, send commands, chat with the bot
.mcp.json             Claude's HTTP connection to this server's `/mcp` endpoint
.claude/              Stelis MCP tools and `pnpm test` pre-approved; the bot's Stop hook
```

The dashboard is a UI like any other. Delete its `ui` entry in `config.ts` to run
without it.

## Reading the code

- `handlers/tickOnRequest.ts`: `fold` reads the server's own log, narrowed to `Tick`, so
  the next number is decided where the log is rather than in a browser. A throw before
  the `emit` would answer the command with `stelis.CommandRejected`.
- `workflows/noteOnTick.ts`: `concurrency: { limit: 1 }` caps the instances in flight, so a tick
  landing mid-note queues instead of spawning a second agent. `execute`'s `result` shape
  types the await, so `noted.line` is a string the completion gate already validated.
- `workflows/summarizeNotes.ts`: `execute`'s `result` shape types the await, so
  `summarized.summary` is a string the completion gate already validated. `command` is a
  function of the step's task id, which is how the id reaches the prompt and its MCP
  calls. The handler returns the summary, which lands in `stelis.WorkflowSucceeded.result`
  for whoever waits on the instance: the bot, when this workflow runs as its tool.
- `bots/notes.ts`: `state` collects pending messages with `getPendingMessages()`. `newSessionPrompt` includes the bot's
  instructions; `reopenedSessionPrompt` includes only the new messages. The selected CLI
  command receives the rendered `session.prompt`. `reopenSession.command` names
  `sessions[0]`, the current conversation's first successful run. Follow-ups less than
  five minutes after the preceding chat message resume it; later messages start fresh.
  Bash is not on the allowlist, which leaves the MCP tools as the session's only way to
  speak.
- `workflows/tick.ts`: `cron("* * * * *")` asks Stelis to start the handler each minute.
  It sends `RequestTick` through the same handler the UI uses, so numbering stays in
  one place. The workflow's trigger, commands, and resulting events share a correlation.
- `ui/notes/projection.ts`: the fold ties a task to its tick through the dispatch's
  `correlationId`. A scheduled tick inherits the schedule event's correlation; a UI tick inherits its command's.
  Completion updates only the note whose worker task ID matches the event.
  It is a pure function of the log, which is
  what lets `ui/notes/tests/projection.test.ts` hand it events and assert on the state.
  `pnpm test` runs it, and needs neither the server nor a browser.
- `ui/notes/App.tsx`: the projection, rendered, and one write: `send`. A run is not in the
  log, so `useRuns` polls `GET /api/runs`, and a run outlives its task, which is why a
  finished note still has a terminal to read. The chat widget borrows that list to know
  whether the bot's latest session still has a terminal to open.
- `ui/notes/chat.ts`: the chat as a fold. `ChatOpened` for this bot over the API picks the
  chat; `correlationId` is what ties a bot session and a tool's `WorkflowSucceeded` to it,
  since everything a chat causes carries the chat id as its story.
  `ui/notes/tests/chat.test.ts` folds events into it the same way the notes test does.
- `ui/notes/Chat.tsx`: the widget. Two writes over `fetch`: `POST /api/bots/notes/chats`
  when no chat is open yet, and `POST /api/chats/:id/messages` for each line. Neither
  response is rendered; the message appears when its event comes back through the log,
  which is the one path everything else takes too. The read marker lives in
  `localStorage`, per chat, since how far you have read is this browser's fact, not the
  log's.
- `ui/notes/main.tsx`: under `stelis start` the server URL is injected; standalone
  `vite` reads `VITE_STELIS_URL` (default http://localhost:1234).

## Chat attachments

Open the **+** menu and choose **Attach file**, or drop files onto the composer. Messages can contain only files.
The notes bot receives each attachment's local `path` in its pending-message JSON and can
read it with its Read tool. History and `stelis_say` waits also include paths.

Uploads default to `.stelis/uploads`, with a limit of 25 MiB per file and five files per
message. Set `uploads: { dir, maxFileSize, maxFiles }` in `config.ts` to change these defaults;
`maxFileSize` is in bytes and a relative `dir` is resolved from the project root. Back up both
Postgres and the upload directory. Startup removes files absent from recorded chat messages.

The bot uses `--permission-mode dontAsk`. If you change its `cwd` or put uploads outside the
project, configure the bot runtime to allow reads from the upload directory. The prompt
already passes through `shellQuote`, which also protects filenames in the attachment JSON.
