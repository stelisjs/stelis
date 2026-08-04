# {{name}}

An [orchid](https://www.npmjs.com/package/event-orchid) project: a cron script for a
clock, a two-state pipeline, one task worked in its own agent session, and a small UI
that can also drive the loop by hand. Nothing external is needed beyond Postgres and
Node >= 24.

## Run it

```
pnpm install
docker compose up -d      # postgres, for the event log
pnpm orchid start
```

```
orchid server    http://localhost:1234    (api + sse firehose)
dashboard        http://localhost:1235
notes            http://localhost:1236
sessions         appendNote
crons            tick (* * * * *)
```

## The loop

1. Once a minute the `tick` cron entry runs `scripts/tick.ts`, which emits a `Tick`
   numbered from the log's own history. Each execution is itself a run on the
   dashboard — the script's terminal in its row, its exit code as its outcome. The
   `notes` UI's **Tick** button emits one on demand; delete the `crons` entry in
   `config.ts` to drive the loop from the button alone.
2. Each `Tick` spawns a `noteOnTick` pipeline instance, which dispatches the
   `appendNote` task and finishes on its outcome.
3. That task is now pending work for someone outside the process — and the
   `sessionConfig` entry gives it a **task session**: `orchid start` spawns
   `orchid claim <task-id> && claude -p '<the task's prompt>' --allowedTools
   "Read,Edit,Write,Bash(orchid:*)"` for that one task, in a PTY of its own. The entry's
   `command` is a function of the task, which is how the task's own `prompt` gets onto the
   command line. `Bash(orchid:*)` is the only shell it gets: enough for the `orchid
   success` / `ask` / `fail` the prompt asks for, and nothing else. Expand the task's row
   on the dashboard's **tasks** tab to watch that terminal — or open the same one from the
   note it belongs to in the `notes` UI, where the **terminal** button puts it in a popup.
4. The prompt tells the agent to finish with `orchid success`, so the session reports the
   outcome itself and exits. `NoteAppended` reaches the pipeline instance, which reaches
   its final state. The dashboard and the `notes` UI both show it — each is a fold over
   the same log.

## Working a task yourself

Delete the `sessionConfig` entry and the same task waits for a human instead:

```
pnpm orchid tasks                 # what is waiting, and the command that takes it
pnpm orchid claim                 # claim the oldest one and paste its prompt into a session
pnpm orchid success --task <id> --data '{"line": "…"}'
```

One session per task either way — the entry only decides whether orchid opens it or you
do. A session that dies holding its claim puts the task back to pending, so nothing is
stranded by a crash or a killed `orchid start`.

`claude -p` is a one-shot: it works the task and exits, and typing into its terminal does
nothing. An entry whose command opens an interactive agent instead — `claude` on the same
prompt, without `-p` — gets a terminal you can type into, wherever it is shown.

## Layout

```
config.ts             what this project declares to orchid
events/events.ts      the event registry — nothing outside it can be appended
tasks/tasks.ts        work items for someone outside the process
pipelines/            state machines that react to events by dispatching tasks
scripts/tick.ts       the clock — a cron script emitting one Tick per run
ui/notes/             a React app: fold the log, emit events back, watch a session
.claude/              `orchid …` pre-approved for a session
```
