# {{name}}

A [stelis](https://www.npmjs.com/package/stelisjs) project: a cron script for a
clock, a command handler, a two-state pipeline, a two-step workflow, one task worked in its
own agent session, and a small UI that can also drive the loop by hand. Nothing external is
needed beyond Postgres and Node >= 24.

## Run it

```
pnpm install
docker compose up -d      # postgres, for the event log
pnpm stelis start
```

```
stelis server    http://localhost:1234    (api + sse firehose)
dashboard        http://localhost:1235
notes            http://localhost:1236
sessions         appendNote
crons            tick (* * * * *)
workflows        summarizeNotes
handlers         RequestTick
```

## The loop

1. Once a minute the `tick` cron entry runs `scripts/tick.ts`, which emits a `Tick`
   numbered from the log's own history. Each execution is itself a run on the dashboard,
   with the script's terminal in its row and its exit code as its outcome. The `notes`
   UI's Tick button sends a `RequestTick` command instead, and the handler in
   `handlers/tickOnRequest.ts` numbers and emits the tick; delete the `crons` entry in
   `config.ts` to drive the loop from the button alone.
2. Each `Tick` spawns a `noteOnTick` pipeline instance, which dispatches the
   `appendNote` task and finishes on its outcome.
3. That task is now pending work for someone outside the process, and the `sessionConfig`
   entry gives it a task session. `stelis start` spawns
   `stelis claim <task-id> && claude --session-id <task-id> '<the task's prompt>'
   --allowedTools "Read,Edit,Write,Bash(stelis:*)" --permission-mode dontAsk` for that one
   task, in a PTY of its own. The entry's
   `command` is a function of the task, which is how the task's own `prompt` gets onto the
   command line. `Bash(stelis:*)` is the only shell it gets: enough for the `stelis
   success`, `ask` and `fail` the prompt asks for, and nothing else. Expand the task's row
   on the dashboard's tasks tab to watch that terminal, or open the same one from the note
   it belongs to in the `notes` UI, where the terminal button puts it in a popup.
4. The prompt tells the agent to finish with `stelis success`, so the session reports the
   outcome itself and exits. `NoteAppended` reaches the pipeline instance, which reaches
   its final state. The dashboard and the `notes` UI both show it, each being a fold over
   the same log.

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

## The workflow

`workflows/summarizeNotes.ts` is the same reacting idea as plain code: an async handler
that handles the `SummarizeNotes` command from `commands/commands.ts`, each
`await execute(...)` spawning a shell command as a run of its own. A command is a request
for exactly one handler to act, recorded in the log beside the events it causes; an event
is a fact any number of readers fold. A step without a `result` schema succeeds or fails on its exit code; one
with a schema spawns a claude session that must report
`stelis success --task $STELIS_TASK_ID --data '{"summary": "…"}'` matching it, and the
await resolves with that data. Trigger it by hand:

```
curl -X POST http://localhost:1234/api/commands \
  -H 'content-type: application/json' -d '{"type": "SummarizeNotes", "payload": {}}'
```

Steps appear on the dashboard's tasks tab under `stelis.workflow.step`, terminal and all.
The claude step also declares a `reopen` (`claude --resume` against the session id the
command assigned), so a finished step offers a reopen button on its run to pick the
conversation back up by hand.
The handler lives only in memory: a restart abandons an instance mid-await and the
dashboard flags it, while every finished step stays on the log. Reach for a workflow when
the flow is a straight line passing data between steps, a pipeline when it is a state
machine reacting to whatever arrives next.

## Working a task yourself

Delete the `sessionConfig` entry and the same task waits for a human instead:

```
pnpm stelis tasks                 # what is waiting, and the command that takes it
pnpm stelis claim                 # claim the oldest one and paste its prompt into a session
pnpm stelis success --task <id> --data '{"line": "…"}'
```

One session per task either way; the entry only decides whether stelis opens it or you
do. A session that dies holding its claim puts the task back to pending, so nothing is
stranded by a crash or a killed `stelis start`.

Between the two there is `/work-tasks`, a command in `.claude/`: one session that claims
whatever is pending, farms each task out to a subagent, raises an `stelis ask` when only a
human can answer, and reports the outcome. Run it with claude code's `/loop` skill from the
repository the work is in, since `claim` filters by the checkout's owner, repo and branch,
and the claiming, working, asking and reporting are hands-off. An empty poll means "nothing yet",
so the loop keeps going until you stop it.

The session is interactive: its terminal takes typing wherever it is shown, and
`--permission-mode dontAsk` keeps the allowlisted tools running when nobody is there to
answer a prompt. `--session-id` names the agent session after the task, and the entry's
`reopen` is what that buys. A finished run's reopen session button runs
`claude --resume <task-id>` in the run's terminal, and the whole conversation is back,
readable and yours to continue. The button is on the dashboard, and in the `notes` popup
once that session has exited.

## Layout

```
config.ts             what this project declares to stelis
events/events.ts      the event registry: nothing outside it can be appended
commands/commands.ts  the command registry: each one a request for exactly one handler
tasks/tasks.ts        work items for someone outside the process
handlers/             one decision and its emit per command
pipelines/            state machines that react to events by dispatching tasks
workflows/            imperative handlers whose awaited steps are runs
scripts/tick.ts       the clock: a cron script emitting one Tick per run
ui/notes/             a React app: fold the log, send commands, watch a session
.claude/              `stelis …` and `pnpm test` pre-approved, and `/work-tasks`
```

The dashboard is a UI like any other. Delete its `ui` entry in `config.ts` to run
without it.

## Reading the code

- `tasks/tasks.ts`: a task's `prompt` is handed to the worker verbatim, so anything it
  should know, including how to report back, has to be written there.
- `handlers/tickOnRequest.ts`: `fold` reads the server's own log, narrowed to `Tick`, so
  the next number is decided where the log is rather than in a browser. A throw before
  the `emit` would answer the command with `stelis.CommandRejected`.
- `pipelines/noteOnTick.ts`: annotating `setup` with `PipelineSetup<typeof tasks>` types
  each dispatch against its task's input schema, and the `tasks` injected into an action
  dispatches inside that instance's scope, so the outcome finds its way back to the
  machine.
- `workflows/summarizeNotes.ts`: `execute`'s `result` shape types the await, so
  `summarized.summary` is a string the completion gate already validated. `command` is a
  function of the step's task id, which is how the id reaches the prompt.
- `scripts/tick.ts`: the tick number comes from the log's own history, because a script that
  exits after every run keeps no count of its own. `readEvents` and `emit` find the server
  themselves (`STELIS_URL`, else this project's `port`) and type both sides against the
  `Tick` definition, so the script names no url and parses no JSON.
- `ui/notes/projection.ts`: the fold ties a task to its tick through the dispatch's
  `correlationId`. A `Tick` starts the story and everything descending from it carries it.
  The guards around `TaskSucceeded` exist because an `stelis ask` raised while working a
  note completes against the same story too. It is a pure function of the log, which is
  what lets `ui/notes/tests/projection.test.ts` hand it events and assert on the state.
  `pnpm test` runs it, and needs neither the server nor a browser.
- `ui/notes/App.tsx`: the projection, rendered, and one write: `send`. Sessions are not in the log, so
  `useSessions` polls `GET /api/sessions`, and a session outlives its task, which is why
  a finished note still has a terminal to read.
- `ui/notes/main.tsx`: under `stelis start` the server URL is injected; standalone
  `vite` reads `VITE_STELIS_URL` (default http://localhost:1234).
