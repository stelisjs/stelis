# orchid — idea, revised

we are creating a library + cli tool + templates. it is called "orchid"
(npm package: `event-orchid`, cli binary: `orchid`; TypeScript config/pipelines run on node's
native TypeScript support (Node >= 24), no tsx/loaders — or write a plain `config.js`).

orchid is a **general-purpose event-sourcing orchestration framework**. the core knows
nothing about AI agents or GitHub — those live in the `dev-workflow` template.

the unifying idea: **every participant folds the event stream into state and emits
events**. a feeder is a headless worker, an agent is a worker whose loop is an LLM
session, a ui is a worker with views, the dashboard is a ui shipped from the npm
package. **the config composes; every piece decomposes** — anything declared in
`config.ts` is hosted by `orchid start`, anything not declared can run standalone
against the server's HTTP API using the same contract.

when the tool is installed, user can invoke:

```
orchid create project-name                          # default: minimal template
orchid create project-name --template=dev-workflow  # the full GitHub story
```

which creates a "project-name" directory:

```
tasks/
  tasks.ts
events/
  events.ts
pipelines/
  finishBranch.ts
feeders/
  githubWatcher.ts
ui/
  issues/
    package.json
.changes/                 # gitignored — before/after file snapshots for code checkpoints
config.ts
docker-compose.yml        # just postgres
tsconfig.json             # erasableSyntaxOnly + verbatimModuleSyntax (what node can run)
package.json
README.md
```

```ts
// config.ts — plain object, no wrapper function
import type { OrchidConfig } from "event-orchid";
import * as events from "./events/events.ts";
import * as tasks from "./tasks/tasks.ts";
import { finishBranch } from "./pipelines/finishBranch.ts";
import { githubWatcher } from "./feeders/githubWatcher.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events,                       // the registry — everything appended is validated against it
  tasks,
  pipelines: [finishBranch],
  feeders: [githubWatcher],
  ui: [
    { port: 1235, entrypoint: "event-orchid/dashboard" }, // dashboard: a ui from the npm package
    { port: 1236, entrypoint: "./ui/issues" },            // a ui from this repo
  ],                                                      // all served in-process (vite middleware)
} satisfies OrchidConfig;
```

## events

users define **name + payload only** via the `event()` helper. the framework owns the
envelope: `id`, `causationId` (id of the message that directly caused this one),
`correlationId` (id of the first event of the whole story, copied to all descendants),
`pipelineId?`, `taskId?`, `origin`, `timestamp`. `id`/`taskId`/`timestamp`/`position` are
always framework-stamped; the lineage fields (`causationId`/`correlationId`/`pipelineId`/
`origin`) come from the metadata a dispatch passes — omitted for a root event.

```ts
// events/events.ts
import { event } from "event-orchid";
import { z } from "zod";

export const IssueReady = event("IssueReady", z.object({
  owner: z.string(),
  repo: z.string(),
  number: z.number(),
  title: z.string(),
}));

export const BranchImplemented = event("BranchImplemented", z.object({
  owner: z.string(),
  repo: z.string(),
  branch: z.string(),
}));

export const BranchRebased = event("BranchRebased", z.object({
  owner: z.string(),
  repo: z.string(),
  branch: z.string(),
  summary: z.string().optional(),   // agent fills this via --data
}));

// also: LintPassed/LintFailed, TestsPassed/TestsFailed, ReadyForReview,
// PipelineFailed, AgentSessionFailed ...

// helpers you get back:
//   IssueReady.create(payload)   typed constructor (validates)
//   IssueReady.is(e)             type guard
```

storage: one append-only postgres `events` table (global position, type, payload jsonb,
metadata jsonb). single global log, no per-entity streams in v0. the schema is
auto-created on first start. task lifecycle transitions are events too, in a reserved
namespace: `orchid.TaskDispatched`, `orchid.TaskClaimed`, `orchid.TaskSucceeded`,
`orchid.TaskFailed`, `orchid.CodeCheckpointed` — so the task board is just a fold over the
log and survives restarts. event schema versioning is out of
scope for v0.

## tasks

**a task is an external work item, not a handler.** `task()` declares a contract:
input schema + which events its outcomes emit. an external process (usually an agent
session a human launched) completes it through the cli.

```ts
// tasks/tasks.ts
import { task } from "event-orchid";
import { z } from "zod";
import { AgentSessionStopped, AgentSessionFailed,
         BranchRebased, BranchImplemented, LintPassed, LintFailed } from "../events/events.ts";

// every task is defined the same way: an input schema + the events its outcomes
// emit. `prompt`/`context` are ordinary input fields; a per-task default keeps the
// prompt fixed while still letting a dispatch override it.
const agentInput = (prompt: string) =>
  z.object({
    owner: z.string(),
    repo: z.string(),
    branch: z.string().optional(),
    prompt: z.string().default(prompt),
    context: z.string().optional(),
  });

export const rebase = task({
  input: agentInput("rebase current branch to main. resolve conflicts. if a human " +
                    "decision is needed use `orchid ask`. when done use `orchid success`."),
  onSuccess: BranchRebased,          // <- this is how the pipeline hears the right event
  onFail: AgentSessionFailed,
});

export const implementBranch = task({
  input: agentInput("implement the github issue. use gh cli for context. ask via " +
                    "`orchid ask`, finish via `orchid success`."),
  onSuccess: BranchImplemented,
  onFail: AgentSessionFailed,
});

export const lint = task({
  input: agentInput("run the linter, fix what it flags."),
  onSuccess: LintPassed,
  onFail: LintFailed,
});
```

- **dispatch = calling the task**: `rebase({ owner, repo })` validates the payload against the
  task's input and appends `TaskDispatched`. imported directly, the task is unbound and produces a
  root, uncorrelated event; inside a pipeline the action receives a `tasks` registry (`config.tasks`
  re-bound to its scope), so `tasks.rebase({...})` also stamps `pipelineId`/`correlationId`/`origin`/
  `causationId` (see pipelines). the binding rides the injected `tasks` — an explicit argument the
  action receives.
- **lifecycle**: `pending → (claim) → running → succeeded | failed`. asking a human is not a
  state of the asking task — an ask is itself a task (see agent flow), so the asker stays
  `running` while it waits. no `maxWorkers` in v0 — launches are manual, the human
  is the scheduler.
- **outcome payload** = `{ ...task.input, ...agentData }` validated against the outcome
  event's schema. if validation fails the cli exits non-zero with the zod error so the
  agent can retry with corrected `--data`; task state is unchanged.

## agent flow

manual-first. dispatch just marks the task pending; the dashboard (and `orchid tasks`)
show it with a copyable prompt and the launch command:

```
orchid claude t-91                        # claim + open `claude` with the generated prompt
orchid claude                             # no id: claim the oldest pending task
orchid claude --type rebase               # oldest pending task of type "rebase"
orchid claude --type rebase --repo web    # unknown flags = equality filters on input fields
orchid claim [t-91|--type ...|--repo ...] # same selection, but paste the prompt yourself
```

task type = the task's key in the config `tasks` registry (`tasks.rebase` → `rebase`).
selection + claim happen server-side in one atomic request, so two humans running
`orchid claude` at the same moment can't grab the same task. `orchid tasks` accepts the
same filters.

an unfiltered claim only ever takes your own task types. asks are tasks too, but they live
under the reserved `orchid.ask` type and are skipped unless asked for by name — so a polling
agent can't pick up a question that was meant for a human.

**git context**: when run inside a git repository, `claim`/`claude` infer `owner`/`repo`
(from the origin remote) and `branch` (current branch) as filters automatically. explicit
flags that conflict with the inferred values are an error — no silent override. inferred
filters only exclude tasks whose input actually declares that field with a different
value, so task types without repo fields still match.

inside the session the agent uses:

```
orchid ask --task t-91 --q keep="conflict in x.ts, keep both branches?"
orchid ask --task t-91 --q keep="..." --q style="tabs or spaces?"   # one form, one round trip
orchid wait t-104                     # resume waiting if the previous call timed out
orchid success --task t-91 --data '{"summary": "rebased, 2 conflicts resolved"}'
orchid fail --task t-91 --data '{"reason": "..."}'
```

**an ask is a task.** `orchid ask` has the server dispatch the built-in ask task against
t-91 and prints its id (say t-104); the agent then long-polls that task's outcome. a human
picks it up like any other work — on the dashboard, from any custom ui, or via
`orchid answer t-104 --keep "yes, keep both"`. the answers print to stdout and the same
session continues with its context intact. if the tool call times out the ask task is
already dispatched, so `orchid wait t-104` resumes the poll without re-asking.

the ask carries the questions and nothing else. the background a human needs to answer is
already in the log — the parent task's input and prompt, its claim, earlier asks and their
answers, its code checkpoints — and a ui folds all of it, so the answer form shows the
story rather than making the agent restate it.

pose every question you can pose at once: they land as one form for the human instead of a
drip of separate cards. a question whose wording depends on an earlier answer is just a
later ask, which is why nothing needs to police "one question at a time" — a sequential
agent can't outrun itself.

**success/fail sequence**: the server rejects unknown or already-completed tasks (no
double completion) but accepts completion from any non-terminal state — claiming is
bookkeeping, not a gate. on valid payload it atomically appends
`orchid.TaskSucceeded { taskId, data }` followed by the outcome event (causation chained,
`pipelineId` copied from the task) and the router delivers it to the pipeline actor. if
the pipeline died in a restart, the events still land and the dashboard flags an orphaned
outcome — the agent's work is never lost. completing a task abandons any ask still pending
against it, so nobody answers a question that no longer matters.

### code checkpoints

`--code-checkpoint` on `claim`/`claude` and `success`/`fail` — **true by default inside a
git repo** (disable with `--code-checkpoint=false`). the point: uis get real before/after
file contents for a task's changes, no git access needed.

- **at claim**: the cli records `baseSha` (HEAD) and the already-dirty files
  (staged/unstaged/untracked), uploads their working contents over http; the server
  stores them under the orchid project's gitignored `.changes/<task-id>/before/<path>`
  and appends
  `orchid.CodeCheckpointed { taskId, phase: "claim", baseSha, files: [{path, status, ref}] }`.
- **at success/fail**: the cli collects commits `baseSha..HEAD` (`[{sha, message, files}]`)
  plus uncommitted changes, uploads current contents to `.changes/<task-id>/after/<path>`
  — and for files that weren't dirty at claim, also the `baseSha` version to `before/`,
  so every changed file has a complete before/after pair. appends
  `orchid.CodeCheckpointed { taskId, phase, baseSha, commits, files: [{path, status, before, after}] }`.
- the completion needs the claim's `baseSha` and dirty set: the cli stashes them in the
  worked repository at `.orchid/checkpoint-<task-id>.json`, a directory that ignores
  itself so a session's `git add -A` cannot commit it. gone (another checkout, a cleaned
  tree) it reads them back from `GET /api/tasks/:id/checkpoint`, which answers with the
  claim-phase checkpoint.
- a failure anywhere in checkpointing — git, the upload, the server — is a warning on
  stderr and nothing more: claim/success/fail semantics are untouched.
- events carry **refs only**; the server serves `.changes/` at `/changes/...`; a ui folds
  the checkpoint events, fetches both versions, and renders diffs client-side. oversized/
  binary files are skipped with a note in the event. `.changes/` ships gitignored in the
  templates.

note: the cli is agent-reachable surface — every command is something an agent might
creatively misuse. that's why there is no generic `orchid emit` in v0.

### example: a self-scheduling worker session

manual-first doesn't mean one-task-per-session. a human can start a single claude
session that polls for work using claude code's `/loop` skill — every minute it claims
whatever is pending for this repo, farms the work out to a subagent, and reports back:

```
cd my-repo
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

the loop never exits on its own — an empty poll just means "nothing yet", and it checks
again a minute later. the human is still the scheduler — they started (and can stop) the
loop — but the claiming, working, asking, and reporting are hands-off. this is the
stepping stone between manual `orchid claude t-91` and future auto-spawn.

## pipelines

plain xstate v5 machines wrapped in a small envelope that answers "when does an
instance start". one actor is spawned per trigger event; every event carrying that
instance's `pipelineId` is forwarded into the actor as an xstate event (type = event
name, payload spread in).

```ts
// pipelines/finishBranch.ts
import { definePipeline } from "event-orchid";
import { BranchImplemented } from "../events/events.ts";

export const finishBranch = definePipeline({
  name: "finishBranch",
  trigger: BranchImplemented,
  input: (e) => ({ owner: e.payload.owner, repo: e.payload.repo, branch: e.payload.branch }),
  // `definePipeline` hands you a wrapped xstate `setup`. it takes the same `types` and
  // `actions` you'd give xstate, except each action also receives `tasks` next to
  // `context`/`event` — the config's task registry, bound to this action's scope.
  machine: (setup) =>
    setup({
      types: {
        context: {} as { owner: string; repo: string; branch: string },   // your fields only
        input:   {} as { owner: string; repo: string; branch: string },
        events:  {} as
          | { type: "BranchRebased" }
          | { type: "LintPassed" } | { type: "LintFailed" }
          | { type: "TestsPassed" } | { type: "TestsFailed" }
          | { type: "AgentSessionFailed" },
      },
      actions: {
        // `tasks.rebase({...})` dispatches: it validates the payload against the task's
        // input and appends TaskDispatched. `tasks` is `config.tasks` re-bound to this
        // action's scope, so pipelineId/correlationId/origin/causationId are stamped for
        // you — you never assemble metadata by hand.
        dispatchRebase: ({ context, tasks }) =>
          tasks.rebase({ owner: context.owner, repo: context.repo, branch: context.branch }),
        dispatchLint:   ({ context, tasks }) => tasks.lint(context),
        dispatchTest:   ({ context, tasks }) => tasks.test(context),
        announceReadyForReview: ({ context }) => { /* emit ReadyForReview */ },
        notifyFailed:           ({ context }) => { /* emit PipelineFailed */ },
      },
    }).createMachine({
      id: "finishBranch",
      context: ({ input }) => input,
      initial: "rebasing",
      states: {
        // note: no awaiting-decision states — ask/answer is handled at the task level
        // (blocking ask), the pipeline just stays in its state until the outcome event.
        // the dashboard shows the pending question from the task fold.
        rebasing: {
          entry: "dispatchRebase",
          on: { BranchRebased: "linting", AgentSessionFailed: "failed" },
        },
        linting: { entry: "dispatchLint", on: { LintPassed: "testing", LintFailed: "failed" } },
        testing: { entry: "dispatchTest", on: { TestsPassed: "done", TestsFailed: "failed" } },
        done:   { type: "final", entry: "announceReadyForReview" },
        failed: { type: "final", entry: "notifyFailed" },
      },
    }),
});
```

**how correlation flows.** `config.tasks` is the one canonical task registry (it also gives each
task its `--type` name and the `taskType` stamped on the event). the `tasks` handed to an action is
that same registry **re-bound to the action's scope**: orchid seeds `pipelineId`/`correlationId`/
`origin` into the actor at spawn and knows `causationId` (the event being handled), so each bound
task stamps all four automatically. calling `tasks.rebase({...})` validates the payload against the
task's input and appends `TaskDispatched` — the author supplies only the payload. no per-pipeline
task list: a pipeline can dispatch anything in `config.tasks`.

`tasks` is a plain argument the action receives, so a deferred call inside a `setTimeout`/`.then()`
still works — the closure keeps it. only **named** actions in the `setup` block get the injected
`tasks`; inline actions written directly in `createMachine` states receive just xstate's
`{ context, event }`, so anything that dispatches lives in a named action.

the tasks imported directly from `../tasks/tasks.ts` are **unbound** — calling one there (the CLI,
a standalone script) dispatches a root, uncorrelated event. binding is what a pipeline adds:

```ts
import { rebase } from "./tasks/tasks.ts";
rebase({ owner: "overleaf", repo: "web", branch: "feat-x" });   // root event, no metadata
```

(the injected `tasks` is typed from the project's `config.tasks`; a pipeline gets that type by
declaring it — e.g. `definePipeline<typeof tasks>` — so `tasks.rebase` autocompletes and its
payload is checked, while `tasks.deploy` is a compile error.)

TBD — **string-shorthand dispatch actions.** `definePipeline` could auto-register a named action
`"tasks.<key>"` per task so a state can write `entry: "tasks.lint"` as sugar for
`({ context, tasks }) => tasks.lint(context)` (dispatch with `context` as the payload unchanged).
covers the common case in one line; the explicit action stays for payload shaping. costs to weigh:
the string form loses the compile-time payload check, and an author-defined action of the same name
would need to take precedence over the auto-registered one.

restart semantics: in-flight **pipelines die on restart** (abandoned at boot, flagged on
the dashboard). tasks survive — their state is a fold over the log, and agent sessions
are external processes that outlive the server; a late `orchid success` whose pipeline
died is flagged as an orphaned outcome so a human can re-trigger.

## feeders

a feeder brings the outside world onto the bus. imperative contract, and it gets
**history access** so it can rebuild its own state the event-sourced way (dedup for free):

```ts
// feeders/githubWatcher.ts
import { defineFeeder } from "event-orchid";
import { IssueReady } from "../events/events.ts";

export const githubWatcher = defineFeeder({
  name: "githubWatcher",
  start: async ({ emit, events, signal }) => {
    const seen = new Set<number>();
    for await (const e of events.read({ types: [IssueReady] })) {
      seen.add(e.payload.number);            // replay own past output before going live
    }
    while (!signal.aborted) {
      for (const issue of await fetchIssuesLabeled("orchid")) {
        if (!seen.has(issue.number)) {
          seen.add(issue.number);
          emit(IssueReady.create({ owner, repo, number: issue.number, title: issue.title }));
        }
      }
      await sleep(30_000, signal);
    }
  },
});
```

declared in config → runs in-process (crashes are restarted with backoff + a
`FeederCrashed` diagnostic event). run standalone with the exact same code — the context
is then backed by the HTTP API instead of the store:

```
orchid feeder ./feeders/githubWatcher.ts --server http://localhost:1234
```

## ui

react apps. the read side is a **client-side projection**: the server exposes the log as
one SSE firehose (history from position 0, then live) and the ui folds it with a pure
reducer. the write side is a generic, schema-validated emit.

```tsx
// ui/issues/src/App.tsx
import { useProjection, useOrchid } from "event-orchid/react";

// open questions are just pending asks — a task type like any other, so the same
// task events that drive the board also drive the question list.
const issuesView = (state, e) => {
  switch (e.type) {
    case "IssueReady":         return { ...state, issues: [...state.issues, e.payload] };
    case "orchid.TaskDispatched":
      return e.payload.taskType === "orchid.ask"
        ? { ...state, asks: [...state.asks, { id: e.payload.taskId, ...e.payload.input }] }
        : state;
    case "orchid.TaskSucceeded":
    case "orchid.TaskFailed":
      return { ...state, asks: state.asks.filter((a) => a.id !== e.payload.taskId) };
    default:                   return state;
  }
};

function App() {
  const state = useProjection(issuesView, { issues: [], asks: [] });
  // `emit` is the generic write path; answering an ask completes a task, so it goes
  // through the task helper instead (lifecycle events are never emitted directly).
  const { emit, succeed } = useOrchid();
  return <IssueBoard
    {...state}
    onAnswer={(askId, answers) => succeed(askId, { answers })}
  />;
}
```

uis declared in `config.ui` are served by `orchid start` in-process (vite middleware
mode, per-ui failure isolation — a broken ui degrades to "that url is down", never takes
orchid down; ui code itself runs in the browser). undeclared uis run themselves with
plain vite against `VITE_ORCHID_URL` (default `http://localhost:1234`).

**the dashboard is a ui like any other** — it's just a `ui` entry in config whose
entrypoint is a package specifier (`event-orchid/dashboard`, shipped as source) instead
of a relative path. no special-casing anywhere: delete the line and there's no
dashboard, change the port by editing the entry. it shows the task board (claim commands,
copyable prompts, answer boxes), pipeline instances with their current machine state,
feeder health, and the live event log with causation/correlation lineage.

## running

```
docker compose up -d      # postgres
orchid start
```

prints:

```
orchid server    http://localhost:1234        (api + sse firehose)
dashboard        http://localhost:1235
issues ui        http://localhost:1236

pending tasks: 1
  t-91  rebase  { repo: "overleaf/web", branch: "feat-x" }
        → orchid claude t-91
```

## cli summary

```
orchid create <name> [--template=minimal|dev-workflow]
orchid start
orchid feeder <path> [--server url]

# agent-facing (http to the server)
orchid claim  [task-id] [--type t] [--<field> value ...] [--code-checkpoint[=false]]
orchid claude [task-id] [--type t] [--<field> value ...] [--code-checkpoint[=false]]
orchid ask --task <id> --q <key>="question" [--q ...]
orchid wait <ask-id>
orchid success --task <id> [--data '{...}'] [--code-checkpoint[=false]]
orchid fail    --task <id> [--data '{...}'] [--code-checkpoint[=false]]

# human-facing
orchid answer <ask-id> --<key> "answer" [--<key> "answer" ...]
orchid tasks [--type t] [--<field> value ...]
```
