# event-orchid

A general-purpose **event-sourcing orchestration framework**. One append-only log of
events in Postgres, state machines that react to them by dispatching work, and a CLI
(`orchid`) that external workers — agent sessions, scripts, humans — use to take that
work and report back.

The core knows nothing about AI agents or GitHub. Events, tasks, pipelines and
projections are generic primitives; the agent workflow lives in a template.

## The two-verb contract

Every participant does the same two things: **fold the event stream into state, emit
events**. The names are kept because they carry intent, not because the contract differs.

| Participant         | Runs                           | Reads via             | Writes via                       |
| ------------------- | ------------------------------ | --------------------- | -------------------------------- |
| Pipeline            | orchid process                 | routed xstate events  | task dispatch → events           |
| Agent (task worker) | external process               | generated prompt      | `orchid ask/success/fail` (HTTP) |
| UI / Dashboard      | browser                        | `useProjection` (SSE) | `emit()` (HTTP)                  |

**Composability principle:** _the config composes; every piece decomposes._ Anything
declared in `config.ts` is hosted by `orchid start`; anything not declared can run
standalone against the server's HTTP API using the same contract. A UI runs under its own
Vite pointed at `VITE_ORCHID_URL`; the dashboard is a `ui` config entry like any other,
with no privileged surface.

## Requirements

- Node **≥ 24** (enforced through `engines`) — config and pipelines are TypeScript loaded
  by Node's native type stripping, so they must be erasable syntax. A plain `config.js`
  works on any supported Node.
- Postgres. The templates ship a `docker-compose.yml` with one.

## Install

The package is `event-orchid`; the command it installs is `orchid`.

```bash
npm install -g event-orchid     # or: pnpm add -g event-orchid
orchid --version
```

Install it globally. Scaffolding happens before a project exists, and the agent-facing
commands (`orchid claim`, `orchid success`, …) run from the checkout the work is in, not
from the project directory — both need `orchid` on your PATH. A scaffolded project also
depends on `event-orchid`, so `pnpm orchid …` inside it runs that project's pinned
version; when the two disagree, the project's is the one that matches its `config.ts`.

## Quickstart

```bash
orchid create my-project
cd my-project
pnpm install
docker compose up -d                      # postgres, for the event log
pnpm orchid start
```

```
orchid server    http://localhost:1234    (api + sse firehose)
dashboard        http://localhost:1235
notes            http://localhost:1236
```

`orchid create <name> [--template minimal|dev-workflow]` scaffolds from a template bundled
in the package, so it works offline and the template always matches the library version. It
refuses to write into a non-empty directory.

## config.ts

The whole project surface, a plain object:

```ts
import type { OrchidConfig } from "event-orchid";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events, // record of event() definitions — the append-time validation registry
  tasks, // record of task() definitions — what may be dispatched
  pipelines: [finishBranch],
  sessionConfig: [
    // which task types get a task session when they are dispatched, and where —
    // one PTY per task, terminal in the run's own row on the runs tab
    { types: ["implement", "review"], cwd: "../the-repo", maxConcurrent: 3 },
  ],
  ui: [
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/issues" },
  ],
} satisfies OrchidConfig;
```

`orchid start` is one Node process: event store, live bus, pipeline actors, task fold,
HTTP API, task sessions, and a Vite dev server per UI entry. The schema is created on
first start.

### The event registry

A project's `events/events.ts` declares its payload shapes once, and everything that reads
or writes the log derives from it — pipelines and scripts under Node, projections in the
browser:

```ts
import { event } from "event-orchid/events";
import { z } from "zod";

export const Tick = event("Tick", z.object({ n: z.number() }));
```

`config.ts` hands the module to orchid whole, so the module's value exports *are* the registry
and every one of them must come from `event()`. Two events sharing a sub-schema keep it a
private const and export only its `z.infer` type.

The import is `event-orchid/events` because this file has two kinds of consumer: `config.ts`
under Node, and any UI that folds the stream. That entry point holds `event()`, `EventDef`
and `Envelope`, and has no runtime imports of its own — a browser bundling the registry does
not pull the server, the event store and the UI host in behind it.

Three entry points in all: `event-orchid/events` for the registry, `event-orchid/react` for
the hooks and components a UI is built from, and `event-orchid` for everything running under
Node.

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

`create` is the other half, and validates before anything leaves the page:
`emit(Tick.create({ n: next }))`.

The module must export nothing but `EventDef`s — `config.ts` hands it to the registry whole.

### Task sessions

A `sessionConfig` entry declares which task types get a **task session**: when a task of
one of them is dispatched, `orchid start` spawns a PTY running the entry's `command` for
that task, supervises it until it exits, and streams it to the expanded task row on the
dashboard. One task, one session, one terminal.

```ts
sessionConfig: [
  {
    types: ["implement", "review"], // built-in `orchid.*` types are never eligible
    cwd: "../the-repo", // where the session runs: decides the git context
    maxConcurrent: 3, // pending tasks beyond it wait, oldest first
    command: "./work-on-task --model opus", // required; the task id is appended to it
  },
  { types: ["write-docs"], cwd: "../the-docs", command: "./write-docs" },
],
```

A task type may be claimed by only one entry. `command` is one shell string, run through
`sh -c`: pipes, redirections and inline `FOO=bar` assignments all work as typed, so a
variable is set inline (`ANTHROPIC_MODEL=opus claude -p …`) rather than through a prop.
`ORCHID_URL` and `ORCHID_CLAIM_ORIGIN=session:<taskId>` are injected, along with the run's
lineage — `ORCHID_TASK_ID` and `ORCHID_CORRELATION_ID` — which is what puts anything the
session [emits](#emitting-from-a-script) on the run's own thread. A written string gets the
task id appended as its last argument; anything that claims that task, works it and reports
an outcome is a valid session command.

Each session runs in a real PTY, which needs the optional dependency `node-pty`, a native
module — a project that declares no `sessionConfig` never loads it. Shutdown signals the
session's whole process group (SIGTERM, then SIGKILL), so nothing outlives `orchid start` —
a compound command whose last program wants a graceful SIGTERM should `exec` it
(`setup && exec worker`). Every session echoes its command line into its own terminal,
dimmed and prompt-prefixed, ahead of the program's output: these are commands nobody typed,
a config wrote them and the task id was appended to them.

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

The task arrives as `{ taskId, taskType, input, correlationId, pipelineId, prompt }` — the
dispatched task, before any claim, with `prompt` rendered by its task definition on the
first read. Nothing is appended to what a function returns: it has the task id and places
it where the command it builds takes one, which is what lets a command run the agent
itself:

```ts
command: (task) =>
  `claude -p ${shellQuote(task.prompt)} --allowedTools "Read,Edit,Write,Bash(orchid:*)"`,
```

`shellQuote` (exported by `event-orchid`) makes a value one shell word, which a prompt has
to be — it is prose, with quotes and newlines in it. A command that wants the task marked
as being worked claims first: `orchid claim ${task.taskId} > /dev/null && claude -p …`.
Nothing else claims for it.

A function that throws, or returns anything but a non-empty string, costs that one task its
session: the failure is logged and the task stays pending for a human, as any command that
cannot spawn does.

A session lasts as long as its task. Once the task reaches an outcome the host closes the
session — an interactive agent goes back to its prompt after reporting rather than
exiting, and the entry's capacity has to come back — with a grace first, because an agent
may still be writing its closing summary. The PTY is all that goes: the session stays on `GET /api/sessions` as `exited`
with its scrollback intact, and the last 20 finished sessions are kept to read.

A session runs once. There is no restart policy: a session that exits leaving its task
still pending is not respawned, and one that dies holding its claim records
`orchid.TaskReleased`, putting the task back to pending for a human or a later boot to
take fresh. `orchid start` sweeps the same way at boot, for tasks a killed process left
claimed by a session that no longer exists.

`sessionConfig` adds to the existing ways of working tasks rather than replacing them: a
task can still be hand-claimed with `orchid claim`, or claimed by a worker orchid does not
host (one that names itself through `ORCHID_CLAIM_ORIGIN`), and those claim origins coexist
with `session:` on one board.

#### Task logs

A terminal's scrollback lives in the process that spawned it, so a restart takes it. What
a session wrote is also recorded in Postgres as it writes it, in a `task_logs` table
`orchid start` creates beside `events`:

| column       | |
| ------------ | ---------------------------------------------------------- |
| `id`         | `bigserial` — write order, which is read order             |
| `task_id`    | the task the session worked                                |
| `chunk`      | raw terminal output, escape sequences and all              |
| `created_at` | when the chunk was written                                 |

This is not the event log: no envelope, no type, nothing folds it. Terminal output is not
a fact anyone replays, so it is stored as what it is — diagnostics.

A PTY gives the program one tty, so stdout and stderr arrive interleaved exactly as the
terminal showed them; there is no separate stderr to read. Recorded around that output are
the echo of the command line the host built (`$ …`) and, at the end,
`[orchid] session exited with code N` — a log that stops mid-output otherwise cannot say
whether the work stopped or the recording did.

Read it back three ways:

```sh
orchid logs <task-id>            # the raw output, as the session wrote it
orchid logs <task-id> --plain    # escape sequences stripped, for a pipe or a file
```

```
GET /api/logs                    # { logs: [...] } — which tasks have one, newest first
GET /api/logs?task=fc754         # narrowed by task id substring, case-insensitive
GET /api/tasks/:id/logs          # { chunks: [...] } — one task's log, in write order
```

In the dashboard, the **logs tab** lists every recorded log with a filter box that narrows
by task id — a substring, because the tail of a uuid is what a reader actually has. Each row
carries the task's type and status where the board still knows them, the size and when it
was last written; opening one shows the log as text. An **expanded task row** shows the same
thing where its terminal was, once the session is gone. The tab is the one that always
works: a task row needs `claimedBy` to still name a session, and a session that crashed had
its claim released, whereas the tab reads the table itself. Its filtering is server-side
because the index is capped at 200 tasks, so a filter has to reach the whole table.

A terminal in the dashboard is always a live PTY — something to type into. A recording never
is: it is a table's contents, shown as text. `plainText` (exported from `event-orchid/react`)
does that flattening, and a UI of your own can use it on `GET /api/tasks/:id/logs` the same
way: escape sequences dropped and carriage-return overwrites resolved, so a session's spinner
reads as `100%` rather than as forty frames of nothing. The stored chunks are untouched —
`orchid logs` without `--plain` hands them over as written, for piping into something that
does interpret them.

Writes are buffered and flushed every 250ms, so a read racing a live session trails it by a
flush, and an opened log is fetched once rather than tailed. A read is a task's whole log in
one response — no paging. Nothing is pruned either: logs are kept until something deletes
them, and `delete from task_logs where created_at < now() - interval '30 days'` is a cron job
away if that is not what a project wants. A database that cannot be written to costs the log,
never the session: the failure is warned about, the oldest buffered output is dropped, and
the session runs on.

### Cron scripts

A `crons` entry runs a script on a schedule, and makes every execution a run on the board:

```ts
crons: {
  // the key is the task type the runs appear under — same namespace as `tasks`
  refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
  nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
},
```

Each matching minute dispatches a fresh run of the entry's type, claims it under
`cron:<taskId>`, and spawns `node <script>` in a PTY — a `.ts` script runs the way the
config itself does, through Node's native type stripping. The exit code is the outcome:
0 records `orchid.TaskSucceeded`, anything else `orchid.TaskFailed`, either way with
`{ exitCode }` in its data. The script needs no orchid awareness at all — no claim, no
CLI — though `ORCHID_URL`, `ORCHID_TASK_ID` and `ORCHID_CORRELATION_ID` are in its
environment, and a script that does want to reach the log has
[`emit` and `readEvents`](#emitting-from-a-script) for it. What it appends belongs to the
run: `{ exitCode: 0 }` is the host's word on the process, and the events beside it are the
script's own account of what it did.

On the dashboard the **schedules tab** lists each entry with its expression, script, next
fire and run count. A cron type is also a row on the **tasks tab**, where opening it shows
the schedule beside the type's latest run and a **run now** button that dispatches
off-schedule (`POST /api/crons/:type/run`, subject to the same skip-while-running rule as
a tick). Each execution is a row on the runs tab, with an **events** count that opens the
event log on what the run appended, the script's terminal in it while the host remembers
it — the last 20 finished runs keep theirs — and its recorded log after that, exactly as
task sessions do. `script` and a relative `cwd` resolve against the project root.

The expression is the classic five fields — minute, hour, day of month, month, day of
week — with `*`, ranges, steps and lists, matched in local time. It is validated at config
load, including that it ever names a real date. There is no catch-up and no queue: a tick
that lands while the entry's previous run is still going is skipped with a warning, and
minutes that pass while `orchid start` is down are simply gone. A run interrupted by a
restart is failed — at shutdown with the signal's exit code where possible, otherwise by
the next boot's sweep — because nothing ever claims a cron run but the tick that
dispatched it.

A cron entry's key must not collide with `tasks` or with any `sessionConfig` type: a cron
run is worked by its script alone. Like task sessions, `crons` needs the optional
`node-pty`; a project that declares neither never loads it.

### `prompt`

What a claimed task tells its worker is part of the task's contract, alongside its input
schema and its outcome events — so a `task()` normally writes one:

```ts
const appendNote = task({
  input: z.object({ n: z.number() }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
  prompt: ({ taskId, input }) => `Append one line to NOTES.md describing tick ${input.n}.

When the line is written:
  orchid success --task ${taskId} --data '{"line": "…"}'
If something is a human's call to make:
  orchid ask --task ${taskId} --q <key>="question"`,
});
```

It is handed to the worker verbatim. orchid adds nothing to it, supplies none of it, and
has no wording of its own to fall back on: if the agent should know something — how to
report the outcome, that `orchid ask` exists — it has to be written here. `input` arrives
parsed against the task's own schema, so its fields are typed.

The server runs it, being the one participant that always has the definitions, and the
claim response carries the result, so `orchid claim`, a task session's command and the
dashboard all show the same text. Nothing in the lifecycle makes an agent follow it — the task only
requires an outcome — so a human who claims one can say whatever they like to their own
session.

**`prompt` is optional, and nothing stands in for one a task does not write.** Not every
task is worked by an agent that has to be told what to do in prose: for one whose type and
input already say it, a prompt would be a restatement, and a `sessionConfig` command that
carries its own instructions needs none either. Leave it out and the absence travels:

- a claim carries no `prompt` field, and `orchid claim` prints the task's input instead —
  the dispatch verbatim, not a prompt dressed up as one;
- `GET /api/tasks/:id/prompt` answers `{ "prompt": null }`, which the dashboard's prompt
  panel shows as "no prompt — this task type defines none";
- a `sessionConfig` command function that reads `task.prompt` for such a type fails that
  session with a message naming the type — a command asking a task to state its work and a
  task with nothing to state is a config at odds with itself.

## Golden path: `minimal`

The default template — a two-state pipeline, one task, a small UI. Nothing external beyond
Postgres.

1. Once a minute the `tick` cron entry runs `scripts/tick.ts`, which emits a `Tick` —
   each execution itself a run on the dashboard. The `notes` UI's **Tick** button emits
   one on demand.
2. Each `Tick` spawns a `noteOnTick` pipeline instance, which dispatches the `appendNote`
   task and finishes on its outcome.
3. That task is now pending work for someone outside the process:

   ```bash
   pnpm orchid tasks                    # what is waiting, and the command that takes it
   pnpm orchid claim                    # claim the oldest one and paste its prompt into a session
   pnpm orchid success --task <id> --data '{"line": "…"}'
   ```

4. `NoteAppended` reaches the pipeline instance, which reaches its final state. The
   dashboard and the `notes` UI both show it — each is a fold over the same log.

## Golden path: `dev-workflow`

The product story: a GitHub issue becomes a branch, the branch is rebased, linted and tested
by agent sessions a human launches, and it comes out ready for review.

```bash
orchid create my-workflow --template dev-workflow
cd my-workflow
pnpm install
docker compose up -d
GITHUB_REPO=owner/repo pnpm orchid start
```

The watcher needs `gh` on your PATH (it uses your existing login), or a `GITHUB_TOKEN` with
read access to the repository's issues.

1. **Label an issue `orchid`.** Within 30 seconds the `githubWatcher` feeder emits
   `IssueReady`. Its seen-set is rebuilt from its own past events, so a restart does not
   re-emit.
2. **`IssueReady` spawns `implementIssue`**, whose only job is to dispatch the
   `implementBranch` task. The dispatch is what makes the work pending — nothing runs it yet.
3. **Work it in a session**, from a checkout of the repository the issue belongs to:

   ```bash
   cd ../the-repo
   orchid tasks
   orchid claim                         # claim the oldest one and paste its prompt into a session
   ```

   `claim` infers `owner`/`repo`/`branch` from the checkout, so a session started in the
   right repository picks up the right work.
4. **Answer its questions.** Inside the session the agent runs
   `orchid ask --task <id> --q <key>="…"` — as many `--q` flags as it has questions, one
   round trip — and blocks. The ask shows up on the dashboard and on the issues UI as one
   form with a field per key; answering completes the ask and the same session continues
   with its context intact. From a terminal the same thing is
   `orchid answer <ask-id> --<key> "…"`.
5. **`orchid success --task <id> --data '{"branch": "…"}'`** emits `BranchImplemented`,
   which spawns `finishBranch`: `rebasing → linting → testing → done`. Each state dispatches
   its task on entry and waits for the outcome, so steps 3–4 repeat for `rebase`, then
   `lint`, then `test`.
6. **`ReadyForReview`.** A stage that reports a real failure
   (`orchid fail --task <id> --data '{"reason": "…"}'`) takes the machine to `failed`, which
   announces `PipelineFailed` naming the stage that lost.

## The worker-loop pattern

Manual-first does not mean one task per session. A single claude session can poll for work
with claude code's `/loop` skill — every minute it claims whatever is pending for this
repository, farms the work out to a subagent, and reports back:

```
cd the-repo
claude "/loop 1m Check for pending orchid work: run \`orchid claim\`. It auto-filters to
this repo's owner/repo/branch from git context. If it exits non-zero there is no work
right now — do nothing this round and keep looping; a task may appear later.
Otherwise note the task id and generated prompt from its
output, and spawn a subagent to carry out that prompt in this repository. If the subagent
hits questions only a human can answer, run
\`orchid ask --task <id> --q <key>=\"<question>\"\`
with every outstanding question in the one call — it prints an ask id and blocks until a
human answers (if the call times out, resume with \`orchid wait <ask-id>\`) —
then pass the answers back to the subagent and let it continue. When the work is done and
verified, run \`orchid success --task <id> --data '{...}'\` (fix and retry if schema
validation rejects it); if it cannot be completed, run
\`orchid fail --task <id> --data '{\"reason\": \"...\"}'\`. Handle one task per iteration."
```

The loop never exits on its own — an empty poll just means "nothing yet". The human is still
the scheduler, having started it and being able to stop it; the claiming, working, asking
and reporting are hands-off.

## Emitting from a script

Anything outside the server — a cron entry's script, a git hook, a one-off — reaches the log
through three functions rather than through `fetch`:

```ts
import { emit, readEvents } from "event-orchid";
import { Tick } from "../events/events.ts";

const ticks = await readEvents(Tick); // payload is typed { n: number }
await emit(Tick.create({ n: (ticks.at(-1)?.payload.n ?? 0) + 1 }));
```

None of them takes a url. All resolve one the way the CLI does: `ORCHID_URL` — injected into
every cron script and task session — then the project's own `port`, then the default. Pass
`{ url }` to override it. An emit carries `origin: "script:<filename>"` unless `{ origin }`
says otherwise, so the log records which script wrote an event, and `create` validates the
payload before it leaves the script. A server that refuses one rejects with an `OrchidError`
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
neither — comments never arrive for an issue nothing has introduced, and a fold needs no
branch for the case where they do. It resolves with an envelope per event in argument order,
at adjacent positions; within the batch each event's `causationId` is the one before it and
all of them share the first's `correlationId`, so the log itself says they belong together.
One `origin` covers the whole append, and an event the server refuses appends none of them.
Use `emit` for the appends that really are one event.

### The run a script's events belong to

A script orchid spawned — a cron entry's, a task session's — runs for a run, and what it
appends is the account of what that run did. It says nothing to become part of it: the host
puts the lineage in the environment, `emit` and `emitAll` read it there beside `ORCHID_URL`,
and the events land carrying the run's task id and the correlation id its dispatch opened.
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
events open a story of their own — their own correlation id, no task id.

`readEvents` reads history as an array: the whole log, or the types named — one definition,
several, or a bare type name, which comes back typed `unknown`. `{ from }` reads only what
came after that log position, so a script resuming where it stopped passes the last position
it saw. It is one read and not a subscription: live events reach a UI through `useProjection`
and anything else through the SSE stream.

## Testing a projection

A projection is a pure function of the log, so testing one stands nothing up: hand it
envelopes, assert on the state. No server, no DOM, no fixtures. The one piece of ceremony
is the envelope itself — a projection reads `type`, `payload` and the odd `correlationId`,
while the rest of an `Envelope` is what the server stamps — and `event-orchid/testing`
fills that in.

```ts
import { TaskDispatched } from "event-orchid/react";
import { testLog } from "event-orchid/testing";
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
every run. The second argument sets what the fold under test actually reads — the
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

The terminal behind a task is not the dashboard's to keep — a project's own `ui` entry
renders the same component:

```tsx
import { SessionTerminal, type TaskState } from "event-orchid/react";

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

It takes `running` (false leaves the scrollback readable and refuses keystrokes, which is
what an exited session gets), `visible` (false hides the terminal without unmounting it, so
scrollback survives a tab switch) and `testId`. It connects to the server the surrounding
`OrchidProvider` names rather than to the origin the page came from — a UI is served on a
port of its own — and loads `@xterm/xterm` and its stylesheet with the first terminal
mounted, so a UI that renders none never pays for them.

The element it renders is a `div.terminal` (`div.terminal.dead` when not running) and
nothing more. Give it a height in your own CSS: the terminal fits itself to the box it is
in, and a box with no height fits to nothing.

Which tasks have a session to show is already in the folded task state: `claimedBy` reads
`session:<taskId>`. Whether that session is still alive is `GET /api/sessions`; a task whose
claim names a session the snapshot no longer lists has a log rather than a terminal. There is
no discovery API beyond those. The `minimal` template's `notes` UI is this in full: it
polls the sessions, puts a **terminal** button on every note whose task has one, and opens
it in a `<dialog>`. The dashboard adds the fallback: the live terminal while the session is
up, `GET /api/tasks/:id/logs` through `plainText` once it is gone.

For a client that is not React, the protocol on `WS /api/sessions/:taskId/terminal` is:

- on connect the server sends the terminal's bounded scrollback as text frames, then live
  output as the PTY produces it;
- the client may send `{"type": "input", "data": "y\r"}` and
  `{"type": "resize", "cols": 120, "rows": 40}`. Anything else is dropped, and the socket
  outlives the session's process — what an exited session wrote stays readable on it.

These endpoints have no auth, and what makes that tolerable is that the upgrade is refused
unless the request's `Origin` is loopback: a real PTY over HTTP is arbitrary command
execution as whoever ran `orchid start`. A UI written against this qualifies because Vite
serves it on `localhost`, not because it is trusted. Reaching a terminal from another
machine is an authentication design, not a matter of loosening the check.

## CLI reference

```
orchid create <name> [--template minimal|dev-workflow]   scaffold (default: minimal)
orchid start                                             run the composed server

# agent-facing (HTTP to config.port)
orchid claim [task-id] [--type t] [--<field> value ...] [--no-git-context]
orchid ask --task <id> --q <key>="question" [--q ...]
orchid wait <ask-id>
orchid success --task <id> [--data '{...}']
orchid fail    --task <id> [--data '{...}']

# human-facing
orchid answer <ask-id> --<key> "answer" [--<key> "answer" ...]
orchid tasks [--type t] [--<field> value ...]
orchid logs <task-id> [--plain]
```

**Task selection.** With no id, `claim` takes the oldest pending task (FIFO) whose
type is not reserved — `orchid.*` types (today just `orchid.ask`) are work for a human, so
taking one means naming it. `--type` filters by the task's key in `config.tasks`; any other
flag is an equality filter on task input fields. Selection and claim are one atomic
server-side request, so concurrent claims cannot race: one wins, the others exit non-zero.
`orchid tasks` takes the same filters and hides nothing.

**Git context.** Inside a git repository, `claim` infers `owner`/`repo` (origin
remote) and `branch` (current branch) as filters; `--no-git-context` turns that off. An
explicit flag conflicting with an inferred value is a hard error, never a silent override.
Inferred filters only exclude tasks whose input declares the field with a different value,
so task types without repo fields still match.

**Session logs.** `orchid logs <task-id>` prints what the task session working that task
wrote — from Postgres, so it works for a session that ended in an earlier `orchid start`.
A task no session ever ran for is not a failure: it says so and exits 0. See
[Task logs](#task-logs).

**Which server.** `--server`, else `ORCHID_URL`, else the port the project's `config.ts`
declares.

There is no `orchid emit`. The CLI is the surface an agent's allowlisted shell sees, and a
generic emit among those commands would let one fake an outcome; a script writes by importing
[`emit`](#emitting-from-a-script) instead. Neither is a security boundary — the port itself
is unauthenticated, see [Limitations](#limitations).

## HTTP API

Everything the CLI and the UIs do goes through these. No auth in v0 — it is a localhost
tool.

| Method | Path                        | Purpose                                                                                    |
| ------ | --------------------------- | ------------------------------------------------------------------------------------------ |
| GET    | `/api/health`               | `{ ok, version }`                                                                            |
| GET    | `/api/events/stream`        | SSE firehose: history from position 0, then live                                             |
| GET    | `/api/events`               | history as one JSON body (`?from=`, `?types=`) — for a client that folds the log once         |
| POST   | `/api/events`               | emit an event, or an array of them as one atomic append; validated against the registry, `orchid.*` types refused; `taskId`/`correlationId` on the body file it under a run |
| GET    | `/api/tasks`                | the task board, with the filters the CLI takes                                               |
| POST   | `/api/tasks/claim`          | atomic select-and-claim (`{ taskId?, type?, filters? }`) → the task plus its rendered `prompt` |
| GET    | `/api/tasks/:id/prompt`     | the prompt a claim of this task would carry, for a reader that is not claiming it            |
| POST   | `/api/tasks/:id/ask`        | dispatch the built-in ask against this task → `202 { askId }`                                 |
| GET    | `/api/tasks/:id/wait`       | long-poll a task's outcome; `204` means "ask again"                                          |
| POST   | `/api/tasks/:id/success`    | complete through the task's `onSuccess` event                                                |
| POST   | `/api/tasks/:id/fail`       | complete through `onFail`                                                                    |
| GET    | `/api/pipelines`            | pipeline instances and their machine state (memory, not the log)                             |
| GET    | `/api/sessions`             | task session health (memory, not the log)                                                    |
| GET    | `/api/crons`                | the declared schedules, each with its next fire and any run in flight                        |
| POST   | `/api/crons/:type/run`      | run a schedule now, without waiting it out → `202`; skipped if a run is already going        |
| WS     | `/api/sessions/:taskId/terminal` | the session's terminal: scrollback, then live output; input and resize back              |
| GET    | `/api/tasks/:id/logs`       | `{ chunks }` — what the task's session wrote, recorded in Postgres and outliving the session  |
| GET    | `/api/logs`                 | `{ logs }` — which tasks have a recorded log, newest first (`?task=` substring)               |

Completion is accepted from any non-terminal state — claiming is bookkeeping, not a gate.
The outcome payload is `{ ...task.input, ...data }` validated against the outcome event's
schema; on failure the zod error comes back to the caller and the task is unchanged, so a
worker can retry with corrected `--data`.

## Limitations

Deliberate v0 exclusions:

- **No event schema versioning.** Changing an event's shape can make old log entries
  unparseable — they are read back exactly as they were written.
- **No auth on the HTTP API.** Anything that can reach the port can emit events and complete
  tasks. It is a localhost tool.
- **Pipelines die on restart.** Machine state lives in memory and never in the log, so every
  in-flight pipeline instance is marked `abandoned` at boot. Tasks survive, being folded from
  the log, and a late `orchid success` still records the work and exits 0; the outcome is
  flagged orphaned so a human can re-trigger.
- **No global `maxWorkers`.** Capacity is per `sessionConfig` entry (`maxConcurrent`), and a
  task type no entry names is still the human's to pick up.
- **No `orchid emit`.** The command surface an agent is given stays narrow: UIs and scripts
  emit over HTTP, agents complete tasks.
- **No checkpointed subscriptions, no migrations tooling, no SSR UIs.**

One behavioural limitation beyond that list, because it shows up in the dashboard: **an ask
dispatched just before its parent task completes can outlive the abandonment sweep** and
remain as a stale question. The sweep finds a parent's pending asks by querying the
asynchronously folded task board, so an ask whose dispatch has not yet folded is absent from
the result set and stays pending. The window is bounded on the far side — an ask cannot
start once the parent's terminal event is appended — and answering a stale question costs
nothing but the keystrokes ([ADR-0005](./orchid/docs/adr/0005-asks-are-tasks.md)).

## Development

The library lives in `orchid/`; `templates/` sits beside it, outside the library's own
boundary, because a template is a project that depends on what `orchid/` builds.

```bash
pnpm install
pnpm build                          # compile the library with tsc → orchid/dist/
node orchid/dist/cli/index.js --version

pnpm test                           # unit tests (no I/O)

docker compose -f orchid/docker-compose.yml up -d
pnpm test:integration               # integration tests (requires Postgres)

./orchid/scripts/fresh-machine.sh   # pack, then install and boot it in a stock node:24
                                    # container (Docker, minutes — not part of the suite)
```

The design is in [`plan.md`](./orchid/plan.md), the domain language in
[`CONTEXT.md`](./orchid/CONTEXT.md), and the decisions behind the model in
[`docs/adr/`](./orchid/docs/adr/).

## License

MIT
