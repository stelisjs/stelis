# stelis

A general-purpose event-sourcing orchestration framework. One append-only log of
events in Postgres, state machines that react to them by dispatching work, and a CLI
(`stelis`) that external workers use to take that work and report back. A worker is an
agent session, a script, or a human.

The core knows nothing about AI agents or GitHub. Events, tasks, pipelines and
projections are generic building blocks, and an agent session is one kind of external
worker taking tasks off the board.

## Install

The package is `stelisjs`; the command it installs is `stelis`.

```bash
npm install -g stelisjs     # or: pnpm add -g stelisjs
stelis --version
```

Install it globally. Scaffolding happens before a project exists, and the agent-facing
commands (`stelis claim`, `stelis success`, …) run from the checkout the work is in rather
than from the project directory, so both need `stelis` on your PATH. A scaffolded
project also depends on `stelisjs`, so `pnpm stelis …` inside it runs that project's
pinned version; when the two disagree, the project's is the one that matches its `config.ts`.

## Create a project

```bash
stelis create my-project
cd my-project
pnpm install
docker compose up -d                      # postgres, for the event log
pnpm stelis start
```

```
stelis server    http://localhost:1234    (api + sse firehose)
dashboard        http://localhost:1235
notes            http://localhost:1236
```

Node >= 24 and Docker (or a Postgres of your own) are all it needs. `stelis create` copies
a template bundled in the package into a new directory, and the project's own README walks
through what it declares and how the loop runs.

## The two-verb contract

Every participant does the same two things: fold the log into state, send commands. A
command is a request for exactly one handler, which folds the same log, decides, and emits
the events that record what happened. `emit` is for a participant that is itself the source
of a fact: a clock ticking, an upload landing, a worker reporting an outcome.

| Participant         | Runs                           | Reads via             | Writes via                       |
| ------------------- | ------------------------------ | --------------------- | -------------------------------- |
| Handler / Workflow  | stelis process                 | `fold`                | `emit`, task dispatch            |
| Pipeline            | stelis process                 | routed xstate events  | task dispatch → events           |
| Agent (task worker) | external process               | generated prompt      | `stelis ask/success/fail` (HTTP) |
| UI / Dashboard      | browser                        | `useProjection` (SSE) | `send()` (HTTP)                  |
| Script              | external process               | `readEvents`          | `send()`, `emit()` (HTTP)        |

The config composes, and every piece of it decomposes. Anything declared in `config.ts` is
hosted by `stelis start`; anything not declared can run standalone against the server's
HTTP API using the same contract. A UI runs under its own Vite pointed at
`VITE_STELIS_URL`, and the dashboard is a `ui` config entry like any other, with no
privileged access.

## Requirements

- Node ≥ 24, enforced through `engines`. Config and pipelines are TypeScript loaded by
  Node's native type stripping, so they must be erasable syntax. A plain `config.js`
  works on any supported Node.
- Postgres. The templates ship a `docker-compose.yml` with one.

## What runs where

A project is Node code and browser code in one repository, and which entry point an import
names decides whether it can be bundled:

| Import                   | Runs                | Holds                                                        |
| ------------------------ | ------------------- | ------------------------------------------------------------ |
| `stelisjs`           | Node only           | the server, event store, config loader, `send` / `emit` / `readEvents` |
| `stelisjs/events`    | anywhere            | `event()`, `command()`, `EventDef`, `CommandDef`, `Envelope`, the registries' own import |
| `stelisjs/react`     | browser             | `useProjection`, `useStelis`, `SessionTerminal`, and the system event definitions a UI folds |
| `stelisjs/testing`   | anywhere            | `testLog()`, for folding a projection in a test               |
| `stelisjs/dashboard` | browser             | the built-in UI, named as a `ui` entrypoint                   |

`stelisjs` is the one to keep out of a UI: it reaches express, `ws` and `node:*`, and a
bundler asked for it pulls the whole server in behind the one name you wanted. Everything a
browser needs is under one of the other entries, and a test walks the emitted import graph of
`stelisjs/react` to keep it that way. A server-only module reaching it fails this
package's own build rather than your page.

Two that surprise. The system event definitions come from `stelisjs/react`, because the
root barrel that also exports them cannot be bundled. Those are `TaskDispatched`,
`TaskSucceeded` and the rest a UI folds beside its own events. And `send`, `emit`, `emitAll`
and `readEvents` are Node only despite being `fetch` wrappers: a script uses them, a page
uses `useStelis` and `useProjection`.

A project's own `events/events.ts` is imported by both halves, `config.ts` under Node and a
projection in the browser, which is why it imports `stelisjs/events` and nothing heavier.

## config.ts

Everything a project declares, in one plain object:

```ts
import type { StelisConfig } from "stelisjs";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events, // record of event() definitions: the append-time validation registry
  commands, // record of command() definitions: each the trigger of exactly one handler
  tasks, // record of task() definitions: what may be dispatched
  handlers: [hideRecipe], // one decision and its emit per command
  pipelines: [finishBranch],
  workflows: [issueFlow], // imperative handlers whose awaited steps are runs
  emitFromUi: false, // a browser writes through send() alone
  crons: {
    // key is the task type the runs appear under; the script is the whole worker
    refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
  },
  sessionConfig: [
    // which task types get a task session when they are dispatched, and where
    { types: ["implement", "review"], cwd: "../the-repo", maxConcurrent: 3 },
  ],
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/issues" },
  ],
} satisfies StelisConfig;
```

`port`, `db` and `events` are the whole requirement; a project declaring nothing else is a
log with an HTTP API in front of it. Every other key adds a participant and can be deleted
on its own, in any combination: no pipelines, no scheduled scripts, no sessions, no UI.
`StelisConfig` marks which is which, and is the thing to read when the question is what a
key accepts.

`stelis start` is one Node process: event store, live bus, pipeline actors, task fold,
HTTP API, task sessions, and a Vite dev server per UI entry. The schema is created on
first start.

### The event registry

A project's `events/events.ts` declares its payload shapes once, and everything that reads
or writes the log derives from it: pipelines and scripts under Node, projections in the
browser.

```ts
import { event } from "stelisjs/events";
import { z } from "zod";

export const Tick = event("Tick", z.object({ n: z.number() }));
```

`config.ts` hands the module to stelis whole, so the module's value exports *are* the registry
and every one of them must come from `event()`. Two events sharing a sub-schema keep it a
private const and export only its `z.infer` type.

The import is [`stelisjs/events`](#what-runs-where) because this file has two kinds of
consumer: `config.ts` under Node, and any UI that folds the stream.

A projection folds with the definitions themselves. `is` narrows an envelope to its payload
type, and a rename in the schema fails the UI's `tsc` alongside every other consumer:

```tsx
import { Tick } from "../../events/events.ts";

function notes(state: State, e: Envelope): State {
  if (Tick.is(e)) {
    return { notes: [...state.notes, { id: e.id, n: e.payload.n }] };
  }
  return state;
}
```

`create` is the other half, and validates before anything leaves the process:
`emit(Tick.create({ n }))`.

### The command registry

An event is a fact any number of readers fold. A command is a request for exactly one
handler to act, and `commands/commands.ts` declares those the same way:

```ts
import { command } from "stelisjs/events";
import { z } from "zod";

export const HideRecipe = command("HideRecipe", z.object({ recipeId: z.string() }));
```

Its handler is one function with the log in scope:

```ts
import { defineHandler } from "stelisjs";

export const hideRecipe = defineHandler({
  trigger: HideRecipe,
  handler: async (cmd, { fold, emit }) => {
    const pages = await fold(pagesReducer, emptyPages);
    if (!pages.has(cmd.payload.recipeId)) throw new Error("not on the pages");
    await emit(RecipeHidden.create({ recipeId: cmd.payload.recipeId }));
  },
});

// config.ts
handlers: [hideRecipe],
```

`fold(reducer, initial, { types?, kinds? })` folds the server's own log through the reducer
a UI's `useProjection` folds with, so the handler decides on the state the UI shows and the
projection has one definition. Runs of one handler are serialised in log order, so the fold
in one sees the emit of the one before. `emit` and `tasks` carry the command's lineage. A
handler has no name and no instance: nothing lists it, and a throw before its first append answers the
command with `stelis.CommandRejected { commandId, command, reason }`, so a refused request
is never silent. A [workflow](#workflows) or a pipeline names a command as its `trigger`
too, for a request whose answer is steps or a machine rather than one decision.

A handler's `trigger` can just as well be an event: `on Tick, dispatch a note` needs a form
with no instance and serialised runs, and any number of handlers may react to the same
event, unlike a command's exactly one.

`config.ts` refuses to load a command with two handlers, a command with none, or a command
sharing an event's name. A command is appended to the same log as events, at the next
position, before its handler runs; everything the handler emits or dispatches carries the
command's id as `causationId`, so reading the log with both kinds shows the request
immediately followed by what it caused.

A UI or script issues one with `send`, and can wait for the answer:

```ts
const outcome = await send(HideRecipe.create({ recipeId }), { await: true });
if (outcome.status === "rejected") show(`refused: ${outcome.reason}`);
```

`send` alone resolves with the command as appended. `{ await: true }` resolves once the
handler has returned or refused, with `status` `done`, `rejected` (nothing appended, the
`reason` set), `failed` (threw after appending) or `pending`, and `caused` holding every
envelope the handler appended. `pending` comes back as a `202` for a handler still running
after 25 seconds, and for a command a pipeline handles, since a machine has no return; the
command is in the log either way.

Projections never meet a command unless they ask. `useProjection`, `readEvents`,
`GET /api/events` and the stream all default to events; `kinds: ["event", "command"]`
opts in, which is what the dashboard does.

`emitFromUi: false` in config makes `POST /api/events` refuse a browser with a message
naming `send`, so a UI's one write path is a command; scripts and workers are unaffected.


### Task sessions

A `sessionConfig` entry declares which task types get a task session. When a task of one of
them is dispatched, `stelis start` spawns a PTY running the entry's `command` for that task,
supervises it until it exits, and streams it to the expanded task row on the dashboard. One
task, one session, one terminal.

```ts
sessionConfig: [
  {
    types: ["implement", "review"], // built-in `stelis.*` types are never eligible
    cwd: "../the-repo", // where the session runs: decides the git context
    maxConcurrent: 3, // pending tasks beyond it wait, oldest first
    command: "./work-on-task --model opus", // required; the task id is appended to it
  },
  { types: ["write-docs"], cwd: "../the-docs", command: "./write-docs" },
],
```

A task type may be claimed by only one entry. `command` is one shell string, run through
`sh -c`: pipes, redirections and inline `FOO=bar` assignments all work as typed, so a
variable is set inline, `ANTHROPIC_MODEL=opus claude -p …`, rather than through a prop.
`STELIS_URL` and `STELIS_CLAIM_ORIGIN=session:<taskId>` are injected, along with the run's
lineage in `STELIS_TASK_ID` and `STELIS_CORRELATION_ID`. That lineage is what puts anything
the session [emits](#emitting-from-a-script) on the run's own thread. A written string gets
the task id appended as its last argument; anything that claims that task, works it and
reports an outcome is a valid session command.

Each session runs in a real PTY, which needs the optional dependency `node-pty`, a native
module. A project that declares no `sessionConfig` never loads it. Shutdown signals the
session's whole process group with SIGTERM, then SIGKILL, so nothing outlives
`stelis start`; a compound command whose last program wants a graceful SIGTERM should
`exec` it, as in `setup && exec worker`. Every session echoes its command line into its own
terminal, dimmed and prompt-prefixed, ahead of the program's output. These are commands
nobody typed: a config wrote them and the task id was appended to them.

Where the command depends on the task, write `command` as a function of it instead. It is
called once per session, just before the spawn, and returns the same one shell string:

```ts
sessionConfig: [
  {
    types: ["implement", "review"],
    command: ({ taskId, taskType, input }) =>
      taskType === "review"
        ? `./work-on-task --model sonnet ${taskId}`
        : `./work-on-task --model ${input.big ? "opus" : "sonnet"} ${taskId}`,
  },
],
```

The task arrives as `{ taskId, taskType, input, correlationId, pipelineId, prompt }`. That
is the dispatched task, before any claim, with `prompt` rendered by its task definition on
the first read. Nothing is appended to what a function returns: it has the task id and
places it where the command it builds takes one, which is what lets a command run the agent
itself:

```ts
command: (task) =>
  `claude -p ${shellQuote(task.prompt)} --allowedTools "Read,Edit,Write,Bash(stelis:*)"`,
```

`shellQuote`, exported by `stelisjs`, makes a value one shell word, which a prompt has
to be. A prompt is prose, with quotes and newlines in it. A command that wants the task
marked as being worked claims first: `stelis claim ${task.taskId} > /dev/null && claude -p …`.
Nothing else claims for it.

A function that throws, or returns anything but a non-empty string, costs that one task its
session: the failure is logged, and the task is failed with it as the reason, as any command
that cannot spawn does.

A session lasts as long as its task. Once the task reaches an outcome the host closes the
session, with a grace period first, because an agent may still be writing its closing
summary. An interactive agent goes back to its prompt after reporting rather than exiting,
and the entry's capacity has to come back. The PTY is all that goes: the session stays on
`GET /api/sessions` as `exited` with its scrollback intact, and the last 20 finished
sessions are kept to read.

A session runs once. There is no restart policy, so the end of a session is the outcome of
the task it was working. A session that exits without its task reporting one fails that
task through the task's own `onFail`, with the exit code in the reason, whether it was
interrupted, crashed, or claimed nothing at all. Exit 0 is no different: nothing was
reported. Pipelines finish on it like any other failure, and a task worth another go is a
fresh dispatch. Two ends mean something else. A task a human claimed with `stelis claim`
out from under the session is left alone. And a session cut short by shutting
`stelis start` down records `stelis.TaskReleased` instead, because that work is waiting to
be picked up and the next boot takes it fresh. `stelis start` sweeps the same way at boot,
for tasks a killed process left claimed by a session that no longer exists.

An `onFail` whose schema demands data only the agent could know cannot be satisfied by the
host. The rejection is warned about and recorded as `stelis.TaskCompletionRejected`, and the
claim is handed back instead.

An entry's `reopen` command brings a finished run back at a prompt, to read and carry on by
hand. Its task is settled by then, so an outcome the resumed agent wants to report belongs to
a fresh dispatch rather than that task.

`sessionConfig` adds to the existing ways of working tasks rather than replacing them. A
task can still be hand-claimed with `stelis claim`, or claimed by a worker stelis does not
host, one that names itself through `STELIS_CLAIM_ORIGIN`. Those claim origins coexist with
`session:` on one board.

#### Task logs

A terminal's scrollback lives in the process that spawned it, so a restart takes it. What
a session wrote is also recorded in Postgres as it writes it, in a `task_logs` table
`stelis start` creates beside `events`:

| column       | |
| ------------ | ---------------------------------------------------------- |
| `id`         | `bigserial`, write order, which is read order              |
| `task_id`    | the task the session worked                                |
| `chunk`      | raw terminal output, escape sequences and all              |
| `created_at` | when the chunk was written                                 |

This is not the event log: no envelope, no type, nothing folds it. Terminal output is not
a fact anyone replays, so it is stored as diagnostics.

A PTY gives the program one tty, so stdout and stderr arrive interleaved exactly as the
terminal showed them; there is no separate stderr to read. Recorded around that output are
the echo of the command line the host built, prefixed `$ `, and at the end
`[stelis] session exited with code N`. Without that last line a log that stops mid-output
cannot say whether the work stopped or the recording did.

Read it back three ways:

```sh
stelis logs <task-id>            # the raw output, as the session wrote it
stelis logs <task-id> --plain    # escape sequences stripped, for a pipe or a file
```

```
GET /api/logs                    # { logs: [...] }, which tasks have one, newest first
GET /api/logs?task=fc754         # narrowed by task id substring, case-insensitive
GET /api/tasks/:id/logs          # { chunks: [...] }, one task's log, in write order
```

In the dashboard, the logs tab lists every recorded log with a filter box that narrows by
task id. It matches a substring, because the tail of a uuid is what a reader actually has.
Each row carries the task's type and status where the board still knows them, the size and
when it was last written; opening one shows the log as text. An expanded task row shows the
same thing where its terminal was, once the session is gone. The tab is the one that always
works: a task row needs `claimedBy` to still name a session, and a session that crashed had
its claim released, whereas the tab reads the table itself. Its filtering is server-side
because the index is capped at 200 tasks, so a filter has to reach the whole table.

A terminal in the dashboard is always a live PTY, something to type into. A recording never
is. It is a table's contents, shown as text. `plainText`, exported from
`stelisjs/react`, does that flattening, and a UI of your own can use it on
`GET /api/tasks/:id/logs` the same way: escape sequences dropped and carriage-return
overwrites resolved, so a session's spinner reads as `100%` rather than as forty frames of
nothing. The stored chunks are untouched, and `stelis logs` without `--plain` hands them
over as written, for piping into something that does interpret them.

Writes are buffered and flushed every 250ms, so a read racing a live session trails it by a
flush, and an opened log is fetched once rather than tailed. A read is a task's whole log in
one response, with no paging. Nothing is pruned either: logs are kept until something deletes
them, and `delete from task_logs where created_at < now() - interval '30 days'` is a cron job
away if that is not what a project wants. A database that cannot be written to costs the log,
never the session: the failure is warned about, the oldest buffered output is dropped, and
the session runs on.

### Cron scripts

A `crons` entry runs a script on a schedule, and makes every execution a run on the board:

```ts
crons: {
  // the key is the task type the runs appear under, same namespace as `tasks`
  refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
  nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
},
```

Each matching minute dispatches a fresh run of the entry's type, claims it under
`cron:<taskId>`, and spawns `node <script>` in a PTY. A `.ts` script runs the way the
config itself does, through Node's native type stripping. The exit code is the outcome:
0 records `stelis.TaskSucceeded`, anything else `stelis.TaskFailed`, either way with
`{ exitCode }` in its data. The script needs no stelis awareness at all, no claim and no
CLI, though `STELIS_URL`, `STELIS_TASK_ID` and `STELIS_CORRELATION_ID` are in its
environment, and a script that does want to reach the log has
[`emit` and `readEvents`](#emitting-from-a-script) for it. What it appends belongs to the
run: `{ exitCode: 0 }` is the host's word on the process, and the events beside it are the
script's own account of what it did. A script watching an outside system for changes is the
common case, and [syncing an outside system](#syncing-an-outside-system) is the shape it
takes.

On the dashboard the schedules tab lists each entry with its expression, script, next
fire and run count. A cron type is also a row on the tasks tab, where opening it shows
the schedule beside the type's latest run and a run now button that dispatches
off-schedule through `POST /api/crons/:type/run`, subject to the same skip-while-running
rule as a tick. Each execution is a row on the runs tab, with an events count that opens the
event log on what the run appended, the script's terminal in it while the host remembers
it, and its recorded log after that, exactly as task sessions do. The last 20 finished runs
keep their terminal. `script` and a relative `cwd` resolve against the project root.

The expression is the classic five fields, minute, hour, day of month, month and day of
week, with `*`, ranges, steps and lists, matched in local time. It is validated at config
load, including that it ever names a real date. There is no catch-up and no queue: a tick
that lands while the entry's previous run is still going is skipped with a warning, and
minutes that pass while `stelis start` is down are gone. A run interrupted by a restart is
failed, at shutdown with the signal's exit code where possible and otherwise by the next
boot's sweep, because nothing ever claims a cron run but the tick that dispatched it.

A cron entry's key must not collide with `tasks` or with any `sessionConfig` type: a cron
run is worked by its script alone. Like task sessions, `crons` needs the optional
`node-pty`; a project that declares neither never loads it.

### Workflows

A `workflows` entry reacts to an event or a command the way a pipeline does, written as
plain code rather than a state machine: an async handler per trigger, each
`await execute(...)` in it spawning a shell command as a full run on the board.

```ts
const issueFlow = defineWorkflow({
  name: "issueFlow",
  trigger: IssueAssigned, // types the handler's event from its schema
  handler: async (issue, { execute, emit }) => {
    await execute({ cwd: "../the-repo", command: "git checkout -b fix" });

    const planned = await execute({
      cwd: "../the-repo",
      command: ({ taskId }) =>
        `claude --session-id ${taskId} ${shellQuote(planPrompt(taskId, issue.payload.url))}`,
      result: { planMarkdown: z.string() }, // → Promise<{ planMarkdown: string }>
    });

    await emit(Planned.create({ plan: planned.planMarkdown }));
  },
});

// config.ts
workflows: [issueFlow],
```

A `maxConcurrent` on the entry caps how many instances run at once; further triggers
queue in memory, in log order, and show as `queued` until a slot frees up, and a restart
drops the queue the way it abandons a running instance.

Every step is a run of the reserved `stelis.workflow.step` type: dispatched with the
instance's lineage, claimed under `step:<taskId>`, spawned in a PTY with `STELIS_URL`,
`STELIS_TASK_ID` and `STELIS_CORRELATION_ID` in its environment, and on the dashboard
with its terminal and recorded log. Without a `result` schema the exit code is the
outcome, like a cron run: 0 succeeds with `{ exitCode }`, anything else fails and the
await rejects with a `WorkflowStepFailure` carrying the fail data, to catch and branch on
or to let fail the instance. With one, the process reports its own outcome —
`stelis success --task $STELIS_TASK_ID --data '{"planMarkdown": "…"}'` — validated against
that schema at the gate every completion goes through, so a malformed report comes back
with the zod issues for the agent to correct, and exiting without reporting fails the
step. The await resolves with the reported data, typed from the shape.

`command` is one shell string, or a function of `{ taskId }` where the prompt needs the id
spliced in before the step exists anywhere else. No `stelis claim`: the host claims before
it spawns, and `ask`/`answer` works from inside a step as it does from a task session. The
handler also gets `emit` and `tasks` (lineage-bound like a pipeline action's), so a
workflow announces its own events and dispatches declared tasks under `workflow:<name>`,
and [`fold`](#the-command-registry) to read the log before a step.

`reopen` in an `execute` brings the finished step back at a prompt, the way a
`sessionConfig` entry's does for a task session: one shell string or a function of
`{ taskId }` (`claude --resume` against the session id `command` assigned), spawned in the
step's own terminal and cwd from the run's reopen button. The step's outcome is recorded
by then, so the reopened process works nothing. Where a session's reopen is declared per
task type in config, a step's lives with its kept run — the last 20 finished steps, in the
host's memory — so a pruned run, or a restart, loses it.

Instances live only in memory, like a pipeline's: a restart abandons one mid-await and the
dashboard flags it, while every finished step stays on the log, and an interrupted step is
failed rather than released. `GET /api/workflows` lists them. Reach for a
[handler](#the-command-registry) when a command is one decision and an emit, a workflow when
the flow is a straight line passing data between steps, a pipeline when it is a state
machine reacting to whatever arrives next. Like the other PTY hosts, `workflows` needs the optional
`node-pty`.

### `prompt`

What a claimed task tells its worker is part of the task's contract, alongside its input
schema and its outcome events, so a `task()` normally writes one:

```ts
const appendNote = task({
  input: z.object({ n: z.number() }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
  prompt: ({ taskId, input }) => `Append one line to NOTES.md describing tick ${input.n}.

When the line is written:
  stelis success --task ${taskId} --data '{"line": "…"}'
If something is a human's call to make:
  stelis ask --task ${taskId} --q <key>="question"`,
});
```

It is handed to the worker verbatim. stelis adds nothing to it, supplies none of it, and
has no wording of its own to fall back on. If the agent should know how to report the
outcome, or that `stelis ask` exists, it has to be written here. `input` arrives
parsed against the task's own schema, so its fields are typed.

The server runs it, being the one participant that always has the definitions, and the
claim response carries the result, so `stelis claim`, a task session's command and the
dashboard all show the same text. Nothing in the lifecycle makes an agent follow it. The
task only requires an outcome, so a human who claims one can say whatever they like to
their own session.

`prompt` is optional, and nothing stands in for one a task does not write. Not every
task is worked by an agent that has to be told what to do in prose: for one whose type and
input already say it, a prompt would be a restatement, and a `sessionConfig` command that
carries its own instructions needs none either. Leave it out and the absence travels:

- a claim carries no `prompt` field, and `stelis claim` prints the task's input instead,
  the dispatch verbatim rather than a prompt dressed up as one;
- `GET /api/tasks/:id/prompt` answers `{ "prompt": null }`, which the dashboard's prompt
  panel shows as "no prompt, this task type defines none";
- a `sessionConfig` command function that reads `task.prompt` for such a type fails that
  session with a message naming the type. A command asking a task to state its work and a
  task with nothing to state is a config at odds with itself.

## The `minimal` template

What `stelis create` scaffolds, and the one worked example of every piece above fitting
together: a cron script for a clock, a command handler behind the UI's one button, a
two-state pipeline, one task worked in its own agent session, a React UI folding the log,
and a test over that fold. Nothing external beyond Postgres.

Its own `README.md` is the walkthrough. It covers the loop end to end, then reads through
the files one by one explaining why each piece is written the way it is. It ships in the
project, beside the code it describes, so it stays true to the version you scaffolded from.

It also ships `/work-tasks` in its `.claude/` directory: one session polling for pending
work, farming each task out to a subagent, and reporting the outcome back. Working tasks by
hand and running that loop reach the same board.

## Emitting from a script

Anything outside the server reaches the log through three functions rather than through
`fetch`. That covers a cron entry's script, a git hook, a one-off:

```ts
import { emit, readEvents } from "stelisjs";
import { Tick } from "../events/events.ts";

const ticks = await readEvents(Tick); // payload is typed { n: number }
await emit(Tick.create({ n: (ticks.at(-1)?.payload.n ?? 0) + 1 }));
```

None of them takes a url. All resolve one the way the CLI does: `STELIS_URL` first, which is
injected into every cron script and task session, then the project's own `port`, then the
default. Pass
`{ url }` to override it. An emit carries `origin: "script:<filename>"` unless `{ origin }`
says otherwise, so the log records which script wrote an event, and `create` validates the
payload before it leaves the script. A server that refuses one rejects with an `StelisError`
carrying its `code` and, for a payload the registry rejects, the zod issues in `details`; a
server that is not up rejects saying which url it tried.

`emitAll` appends several events as one fact. A script syncing an issue tracker meeting an
issue for the first time has one: the issue, and the comments it already carries.

```ts
await emitAll([
  IssueCreated.create(snapshot),
  CommentsAdded.create({ key, comments }),
]);
```

The batch is a single atomic append, so a projection folding the log sees both events or
neither. Comments never arrive for an issue nothing has introduced, and a fold needs no
branch for the case where they do. It resolves with an envelope per event in argument order,
at adjacent positions; within the batch each event's `causationId` is the one before it and
all of them share the first's `correlationId`, so the log itself says they belong together.
One `origin` covers the whole append, and an event the server refuses appends none of them.
Use `emit` for the appends that really are one event.

`send` issues a command the same way, against the command registry:
`await send(SummarizeNotes.create({}))`, and `{ await: true }` resolves with the handler's
outcome as [described above](#the-command-registry). `readEvents` reads events unless
`{ kinds: ["event", "command"] }` asks for both.

### The run a script's events belong to

A script stelis spawned, whether from a cron entry or a task session, runs for a run, and
what it appends is the account of what that run did. It says nothing to become part of it:
the host puts the lineage in the environment, `emit` and `emitAll` read it there beside
`STELIS_URL`, and the events land carrying the run's task id and the correlation id its
dispatch opened.
The runs tab counts them on the run's row and opens the event log on them; the event's own
lineage panel lists the dispatch, the claim and the outcome beside it. A pipeline dispatches
its tasks under its own correlation id, so a run it started has its script's events in the
pipeline's story too.

```ts
await emit(IssueCreated.create(snapshot));                                  // the run's
await emit(IssueCreated.create(snapshot), { run: { taskId, correlationId } }); // another's
await emit(HeartbeatSent.create({}), { run: null });                        // no run
```

A batch belongs to one run the way it carries one `origin`: two runs in the same `emitAll`
is a 400 that appends none of them. A script run by hand has no variables to read, so its
events open a story of their own, under a fresh correlation id and no task id.

`readEvents` reads history as an array: the whole log, or the types named. Name one
definition, several, or a bare type name, which comes back typed `unknown`. `{ from }`
reads only what came after that log position, so a script resuming where it stopped passes
the last position it saw. It is one read and not a subscription: live events reach a UI
through `useProjection` and anything else through the SSE stream.

### Syncing an outside system

A script that watches something stelis does not own, an issue tracker or a queue or a
directory, has to know what it has already reported, and the log it writes to is the
record of that. It keeps no state of its own: it folds its own past events into a set of
what it has seen, asks the outside system what is there now, and appends the difference.

```ts
const seen = new Set((await readEvents(IssueCreated)).map((e) => e.payload.key));

for (const issue of await fetchOpenIssues()) {
  if (seen.has(issue.key)) continue;
  await emitAll([
    IssueCreated.create(issue),
    CommentsAdded.create({ key: issue.key, comments: issue.comments }),
  ]);
}
```

The set is rebuilt from history on every run, so nothing has to survive the process: a
restart, a crash mid-loop or a `run now` between ticks re-derives exactly what was already
emitted and re-emits none of it. Reporting each issue as one atomic append is what keeps
that true partway through: the issue and its comments land together or not at all, so a
fold never meets comments for an issue it has not seen, and a loop that dies at the fifth
of twenty leaves four whole issues on the log and nothing half-told.

This is why the work is a [cron script](#cron-scripts) rather than a process that stays up.
A run that exits has an outcome, a terminal and a row on the board; a long-lived poller has
none of those, and its progress lives in memory nothing else can read.

## Testing a projection

A projection is a pure function of the log, so testing one stands nothing up: hand it
envelopes, assert on the state. No server, no DOM, no fixtures. The one piece of ceremony
is the envelope itself. A projection reads `type`, `payload` and the odd `correlationId`,
while the rest of an `Envelope` is what the server stamps, and `stelisjs/testing`
fills that in.

```ts
import { TaskDispatched } from "stelisjs/react";
import { testLog } from "stelisjs/testing";
import { Tick } from "../../../events/events.ts";
import { initial, notes } from "../projection.ts";

const log = testLog();
const tick = log(Tick.create({ n: 1 }));
const dispatched = log(
  TaskDispatched.create({ taskId: "t-1", taskType: "appendNote", input: { n: 1 } }),
  { correlationId: tick.id },
);

expect([tick, dispatched].reduce(notes, initial).notes).toEqual([
  { id: tick.id, n: 1, taskId: "t-1" },
]);
```

`testLog()` is a log's worth of positions: each call stamps the next `id`, `position` and
`timestamp`, counting from the call that made the log, so a test folds the same events
every run. The second argument sets what the fold under test actually reads: the
`correlationId` above is the thread tying a dispatch to the tick that caused it. Passing
`create()`'s pending event rather than a type and an object is what types the payload and
validates it against the registry, so a test cannot fold an event the log would refuse.

This is what a reducer in a file of its own buys: `minimal` keeps the notes fold in
`ui/notes/projection.ts`, imports it into `ui/notes/App.tsx`, and tests it beside it in
`ui/notes/tests/projection.test.ts`. `pnpm test` in a scaffolded project runs it.

The other direction is `readEvents()` in a script, folded through the same reducer,
printing what the page would show. The two catch different things: the real log proves the
projection survives the data the project has actually produced, and a built array reaches
the orderings, duplicates and absent predecessors it has not produced yet.

## Terminals in a UI you write

The terminal behind a task is not the dashboard's to keep. A project's own `ui` entry
renders the same component:

```tsx
import { SessionTerminal, type TaskState } from "stelisjs/react";

function Work({ task }: { task: TaskState }) {
  return task.claimedBy?.startsWith("session:") ? (
    <SessionTerminal taskId={task.taskId} />
  ) : (
    <Prompt task={task} />
  );
}
```

There is no second component: a session this process no longer hosts has no PTY to attach to,
so a UI shows its [task log](#task-logs) as text instead.

It takes three props. `running: false` leaves the scrollback readable and refuses
keystrokes, which is what an exited session gets. `visible: false` hides the terminal
without unmounting it, so scrollback survives a tab switch. And `testId`. It connects to
the server the surrounding `StelisProvider` names rather than to the origin the page came
from, because a UI is served on a port of its own, and it loads `@xterm/xterm` and its
stylesheet with the first terminal mounted, so a UI that renders none never pays for them.

The element it renders is a `div.terminal`, or `div.terminal.dead` when not running, and
nothing more. Give it a height in your own CSS: the terminal fits itself to the box it is
in, and a box with no height fits to nothing.

Which tasks have a session to show is already in the folded task state: `claimedBy` reads
`session:<taskId>`. Whether that session is still alive is `GET /api/sessions`; a task whose
claim names a session the snapshot no longer lists has a log rather than a terminal. There is
no discovery API beyond those. The `minimal` template's `notes` UI is this in full: it
polls the sessions, puts a terminal button on every note whose task has one, and opens
it in a `<dialog>`. The dashboard adds the fallback: the live terminal while the session is
up, `GET /api/tasks/:id/logs` through `plainText` once it is gone.

For a client that is not React, the protocol on `WS /api/sessions/:taskId/terminal` is:

- on connect the server sends the terminal's bounded scrollback as text frames, then live
  output as the PTY produces it;
- the client may send `{"type": "input", "data": "y\r"}` and
  `{"type": "resize", "cols": 120, "rows": 40}`. Anything else is dropped, and the socket
  outlives the session's process, so what an exited session wrote stays readable on it.

These endpoints have no auth, and what makes that tolerable is that the upgrade is refused
unless the request's `Origin` is loopback: a real PTY over HTTP is arbitrary command
execution as whoever ran `stelis start`. A UI written against this qualifies because Vite
serves it on `localhost`, not because it is trusted. Reaching a terminal from another
machine is an authentication design, not a matter of loosening the check.

## CLI reference

```
stelis create <name> [--template minimal]                scaffold (default: minimal)
stelis start                                             run the composed server

# agent-facing (HTTP to config.port)
stelis claim [task-id] [--type t] [--<field> value ...] [--no-git-context]
stelis ask --task <id> --q <key>="question" [--q ...]
stelis wait <ask-id>
stelis success --task <id> [--data '{...}']
stelis fail    --task <id> [--data '{...}']

# human-facing
stelis answer <ask-id> --<key> "answer" [--<key> "answer" ...]
stelis tasks [--type t] [--<field> value ...]
stelis task <task-id>
stelis events [--type t ...] [--<field> value ...] [--from p] [--last n] [--json]
stelis logs <task-id> [--plain]
```

**Task selection.** With no id, `claim` takes the oldest pending task, FIFO, whose
type is not reserved. The `stelis.*` types, today just `stelis.ask`, are work for a human, so
taking one means naming it. `--type` filters by the task's key in `config.tasks`; any other
flag is an equality filter on task input fields. Selection and claim are one atomic
server-side request, so concurrent claims cannot race: one wins, the others exit non-zero.
`stelis tasks` takes the same filters and hides nothing.

**Git context.** Inside a git repository, `claim` infers `owner` and `repo` from the origin
remote and `branch` from the current branch, and uses them as filters. `--no-git-context`
turns that off. An
explicit flag conflicting with an inferred value is a hard error, never a silent override.
Inferred filters only exclude tasks whose input declares the field with a different value,
so task types without repo fields still match.

**Reading the log.** `stelis events` prints the last stretch of the log, each line carrying
position, type, time and a payload summary, so asking what happened never needs a database
client. `--type` is repeatable and filters by event type, `--<field> <value>` is an equality
filter on a top-level payload field, `--from <position>` reads forward from a cursor,
`--last <n>` caps the answer at 20 by default unless `--from` is given, and `--json` prints
whole envelopes for `jq`. `stelis task <task-id>` shows one run in full: status, input, who
claimed it, the outcome's payload, and the pipeline instance that dispatched it.

**Session logs.** `stelis logs <task-id>` prints what the task session working that task
wrote. It reads Postgres, so it works for a session that ended in an earlier `stelis start`.
A task no session ever ran for is not a failure: it says so and exits 0. See
[Task logs](#task-logs).

**Which server.** `--server`, else `STELIS_URL`, else the port the project's `config.ts`
declares.

There is no `stelis emit`. The CLI is what an agent's allowlisted shell sees, and a generic
emit among those commands would let one fake an outcome; a script writes by importing
[`emit`](#emitting-from-a-script) instead. Neither is a security boundary, because the port
itself is unauthenticated. See [Limitations](#limitations).

## HTTP API

Everything the CLI and the UIs do goes through these. No auth in v0; it is a localhost
tool.

| Method | Path                        | Purpose                                                                                    |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/api/health`               | `{ ok, version }`                                                                            |
| GET    | `/api/events/stream`        | SSE firehose: history from position 0, then live; events only unless `?kinds=event&kinds=command` |
| GET    | `/api/events`               | history as one JSON body (`?from=`, `?types=`, `?kinds=` to include commands, `?limit=`, any other parameter a payload-field equality filter) |
| POST   | `/api/events`               | emit an event, or an array of them as one atomic append; validated against the registry, `stelis.*` types refused; `taskId`/`correlationId` on the body file it under a run; refused from a browser under `emitFromUi: false` |
| POST   | `/api/commands`             | send one command; validated against the command registry with the same origin rules, recorded before its handler runs; `?await=1` answers with the handler's outcome, `202 pending` once `?timeoutMs=` (25s at most) runs out |
| GET    | `/api/tasks`                | the task board, with the filters the CLI takes                                               |
| GET    | `/api/tasks/:id`            | one task's folded state: status, input, claim origin, outcome data, pipeline                 |
| POST   | `/api/tasks/claim`          | atomic select-and-claim (`{ taskId?, type?, filters? }`) → the task plus its rendered `prompt` |
| GET    | `/api/tasks/:id/prompt`     | the prompt a claim of this task would carry, for a reader that is not claiming it            |
| POST   | `/api/tasks/:id/ask`        | dispatch the built-in ask against this task → `202 { askId }`                                 |
| GET    | `/api/tasks/:id/wait`       | long-poll a task's outcome; `204` means "ask again"                                          |
| POST   | `/api/tasks/:id/success`    | complete through the task's `onSuccess` event                                                |
| POST   | `/api/tasks/:id/fail`       | complete through `onFail`                                                                    |
| GET    | `/api/pipelines`            | pipeline instances and their machine state (memory, not the log)                             |
| GET    | `/api/workflows`            | workflow instances and their step progress (memory, not the log)                             |
| GET    | `/api/sessions`             | task session health (memory, not the log)                                                    |
| GET    | `/api/crons`                | the declared schedules, each with its next fire and any run in flight                        |
| POST   | `/api/crons/:type/run`      | run a schedule now, without waiting it out → `202`; skipped if a run is already going        |
| WS     | `/api/sessions/:taskId/terminal` | the session's terminal: scrollback, then live output; input and resize back              |
| GET    | `/api/tasks/:id/logs`       | `{ chunks }`, what the task's session wrote, recorded in Postgres and outliving the session   |
| GET    | `/api/logs`                 | `{ logs }`, which tasks have a recorded log, newest first, narrowed by `?task=` substring    |

Completion is accepted from any non-terminal state, because claiming is bookkeeping rather
than a gate.
The outcome payload is `{ ...task.input, ...data }` validated against the outcome event's
schema; on failure the zod error comes back to the caller and the task is unchanged, so a
worker can retry with corrected `--data`.

## Limitations

Deliberate v0 exclusions:

- **No event schema versioning.** Changing an event's shape can make old log entries
  unparseable, because they are read back exactly as they were written.
- **No auth on the HTTP API.** Anything that can reach the port can emit events and complete
  tasks. It is a localhost tool.
- **Pipelines and workflows die on restart.** Machine state and a handler's position between
  steps live in memory and never in the log, so every in-flight instance is marked
  `abandoned` at boot. Tasks survive, being folded from the log, and a late `stelis success`
  still records the work and exits 0; the outcome is flagged orphaned so a human can
  re-trigger.
- **No global `maxWorkers`.** Capacity is per `sessionConfig` entry (`maxConcurrent`), and a
  task type no entry names is still the human's to pick up.
- **No `stelis emit`.** The set of commands an agent is given stays narrow: UIs and scripts
  emit over HTTP, agents complete tasks.
- **No checkpointed subscriptions, no migrations tooling, no SSR UIs.**

One behavioural limitation beyond that list, because it shows up in the dashboard: an ask
dispatched just before its parent task completes can outlive the abandonment sweep and
remain as a stale question. The sweep finds a parent's pending asks by querying the
asynchronously folded task board, so an ask whose dispatch has not yet folded is absent from
the result set and stays pending. The window is bounded on the far side, since an ask cannot
start once the parent's terminal event is appended, and answering a stale question costs
nothing but the keystrokes. See [ADR-0005](./stelis/docs/adr/0005-asks-are-tasks.md).

## Development

The library lives in `stelis/`; `templates/` sits beside it, outside the library's own
boundary, because a template is a project that depends on what `stelis/` builds.

```bash
pnpm install
pnpm build                          # compile the library with tsc → stelis/dist/
node stelis/dist/cli/index.js --version

pnpm test                           # unit tests (no I/O)

docker compose -f stelis/docker-compose.yml up -d
pnpm test:integration               # integration tests (requires Postgres)

./stelis/scripts/fresh-machine.sh   # pack, then install and boot it in a stock node:24
                                    # container (Docker, minutes, not part of the suite)
```

The design is in [`plan.md`](./stelis/plan.md), the domain language in
[`CONTEXT.md`](./stelis/CONTEXT.md), and the decisions behind the model in
[`docs/adr/`](./stelis/docs/adr/).

## License

MIT
