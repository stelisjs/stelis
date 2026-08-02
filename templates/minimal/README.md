# {{name}}

An [orchid](https://www.npmjs.com/package/event-orchid) project: a timer feeder, a
two-state pipeline, one task for a worker, and a small UI. Nothing external is
needed beyond Postgres and Node >= 24.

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
```

## The loop

1. The `timer` feeder emits a `Tick` on start and every 30 seconds after that. Its
   count is rebuilt from history, so a restart continues rather than repeats.
2. Each `Tick` spawns a `noteOnTick` pipeline instance, which dispatches the
   `appendNote` task and finishes on its outcome.
3. That task is now pending work for someone outside the process:

```
pnpm orchid tasks                 # what is waiting, and the command that takes it
pnpm orchid claude                # claim the oldest one and work it in a claude session
pnpm orchid claim                 # or claim it and paste the prompt somewhere yourself
pnpm orchid success --task <id> --data '{"line": "…"}'
```

4. `NoteAppended` reaches the pipeline instance, which reaches its final state. The
   dashboard and the `notes` UI both show it — each is a fold over the same log.

The `notes` UI's button emits a `Tick` of its own, which runs the same loop without
waiting for the timer.

## The worker loop

One claude session can take the work as it appears, instead of one session per task.
`.claude/commands/work.md` is a single round of it — claim a task, farm the work out to
a subagent, report the outcome — and claude code's `/loop` skill repeats it.

`orchid start` already launches that session: the `claude-worker` entry in
`config.launch` runs
`claude --model opus --effort medium --permission-mode acceptEdits '/loop 1m /work'`
in a real terminal, shown on the dashboard's **launch** tab, where its questions can
be answered by typing into it.
Delete the entry to schedule workers yourself — for example a shell loop of headless
rounds:

```
while :; do orchid tasks --wait >/dev/null && claude -p "/work" --permission-mode acceptEdits; done
```

`--wait` blocks until a task is claimable and returns the moment one is, so nothing
polls and no round is spent on an empty board. Each round is a fresh headless session,
which is why the loop outlives any of them. Either way the human is still the
scheduler — they started it and can stop it — but claiming, working and reporting are
hands-off.

## Layout

```
config.ts             what this project declares to orchid
events/events.ts      the event registry — nothing outside it can be appended
tasks/tasks.ts        work items for someone outside the process
pipelines/            state machines that react to events by dispatching tasks
feeders/              headless participants bringing outside facts onto the bus
ui/notes/             a React app: fold the log, emit events back
.claude/              the /work command, and `orchid …` pre-approved for a session
```
