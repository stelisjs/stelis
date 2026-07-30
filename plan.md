# Orchid — Design Plan

Consolidated decisions from the design interview (July 2026). Supersedes ambiguities in `idea.md`.

## 1. Identity

Orchid is a **general-purpose event-sourcing orchestration framework**. The core knows nothing
about AI agents or GitHub — events, tasks, pipelines, feeders, and projections are generic
primitives. The agent/GitHub workflow lives entirely in the `dev-workflow` template.

**Unifying model:** every participant has the same two-verb contract — _fold the event stream
into state, emit events_. Feeders, pipelines, agent tasks, UIs, and the dashboard are named
flavors of that one contract (names kept public because they carry intent):

| Participant         | Runs                           | Reads via             | Writes via                       |
| ------------------- | ------------------------------ | --------------------- | -------------------------------- |
| Feeder              | orchid process (or standalone) | `events.read()`       | `emit()`                         |
| Pipeline            | orchid process                 | routed xstate events  | task calls → events              |
| Agent (task worker) | external process               | generated prompt      | `orchid ask/success/fail` (HTTP) |
| UI / Dashboard      | browser                        | `useProjection` (SSE) | `emit()` (HTTP)                  |

**Composability principle:** _the config composes; every piece decomposes._ Anything declared
in `config.ts` is hosted by `orchid start`; anything not declared can run standalone against
the server's HTTP API using the same contract.

## 2. Repo & packaging

- **One repo, one npm package**: `event-orchid` (verified available; `eventorchid` is blocked
  for others by npm punctuation rules). CLI binary is **`orchid`**; the product is informally
  called "orchid".
- Library exports + CLI bin in the same package (the Vite model). Users install as a
  devDependency and run via `pnpm orchid …` / `npx`.
- `templates/` directory in the repo, **bundled into the package** so `orchid create` works
  offline and template version always matches the library.

## 3. Stack

Node **≥ 24 (LTS)**, TypeScript, **ESM-only**, pnpm. User `config.ts`/pipelines are loaded via
Node's **native TypeScript type stripping** (stable since Node 24) — no `tsx`/loader. This
constrains user code to erasable syntax (no `enum`/runtime `namespace`/parameter properties,
explicit import extensions); templates ship `"erasableSyntaxOnly": true` +
`"verbatimModuleSyntax": true` so the compiler enforces it. The framework ships precompiled to
JS (`tsc` → `dist/`) so the published package imports on any Node without a TS toolchain; the
loader also accepts a plain **`config.js`** (`.ts` preferred when both exist), so writing config in TypeScript is a Node-24 convenience rather than a hard requirement.
Core deps: **zod v4**, **xstate v5**, `pg`, Vite (in-process UI/dashboard serving).
Tests: **vitest**.

## 4. Event store & bus

- **Own minimal Postgres event store** (~small, no framework dependency). Single append-only
  `events` table: `global_position bigserial, stream_id (defaulted), version, type, payload jsonb,
metadata jsonb, created_at`, with `unique (stream_id, version)`.
- **Stream model: one global log + per-stream versioning.** Envelope (framework-owned):
  `id, causationId, correlationId, pipelineId?, taskId?, origin, timestamp, streamId, version?`.
  `global_position` is the total order for replay and the bus; a `stream_id` groups an aggregate's
  events (e.g. a GitHub issue) and `version` is its 1-based per-stream counter. Appends may pass an
  `expectedVersion` for optimistic concurrency — the store rejects the write (`ConcurrencyError`)
  if the stream has already moved past it. The default `$all` stream is unversioned
  (`expectedVersion` defaults to `"any"`); most appends use it.
- **Delivery: live-only in-memory bus.** Appended events are fanned out in-process via an
  emitter. The Postgres log is _history_: replayed by feeders, projections, and the task fold
  at boot — it is not a delivery/checkpoint mechanism. No consumer checkpoints in v0.
- Orchid **auto-creates its schema on first start**; no migrations tooling in v0.

## 5. Event API

```ts
const BranchDiffChanged = event("BranchDiffChanged", z.object({ owner, repo, branch, ... }));
BranchDiffChanged.create(payload)   // typed constructor
BranchDiffChanged.is(e)             // type guard
```

Users define **name + payload only**; the envelope is framework-owned. Reserved system
namespace `orchid.*` for lifecycle events (see §7). Event **schema versioning is out of scope
for v0** (documented limitation: changing an event's shape can make old log entries unparseable).

## 6. Process model

`orchid start` is a **single Node process**: event store client, live bus, feeders, pipeline
actors, task fold, HTTP API, dashboard, and any config-declared UIs (Vite middleware mode).
Postgres (via docker-compose) is the only external process.

**Restart semantics:**

- In-flight **pipelines die on restart** — abandoned at boot, flagged on the dashboard.
- **Task state survives** restarts because it is derived from the log (§7): external agent
  sessions outlive the server and their `orchid success/ask` still lands.
- Outcome events whose `pipelineId` matches no live actor are flagged as **orphaned** on the
  dashboard; a human re-triggers.

## 7. Tasks

**A task is an external work item** — a contract, not a handler:

```ts
// Every task is defined independently: an input schema + its outcome events.
// `prompt`/`context` are ordinary input fields (a per-task default keeps the
// prompt fixed while still allowing a dispatch-time override).
const rebase = task({
  input: z.object({
    owner, repo, branch,
    prompt: z.string().default("rebase current branch…"),
    context: z.string().optional(),
  }),
  onSuccess: BranchRebased,
  onFail: AgentSessionFailed,
});
```

- **Dispatch = calling the task**: `rebase({ owner, repo })` validates the payload and appends
  `TaskDispatched`. Imported directly it is unbound — a standalone, root event. Inside a pipeline
  action the injected `tasks` registry (`config.tasks` bound to the action's scope) stamps
  `pipelineId`/`causationId`/`correlationId`/`origin` automatically (§9).
- **Lifecycle**: `pending → (claim) → running → succeeded | failed`. Asking a human is not a
  state of the asking task — it is a second task (§8), so the asker stays `running` while it
  waits.
- **Task state = fold over system events in the log** (no tasks table):
  `orchid.TaskDispatched / TaskClaimed / TaskSucceeded / TaskFailed`. Rebuilt at boot by
  replay; full audit trail for free.
- **One task ships with the framework**: the ask, registered under the reserved type
  `orchid.ask` beside the user's `config.tasks` (users never declare it).
  Input `{ parentTaskId, questions: Record<string, string> }`; `onSuccess`
  `orchid.AskAnswered { parentTaskId, answers }`, `onFail`
  `orchid.AskAbandoned { parentTaskId, reason }`. It is the one task orchid dispatches on a
  participant's behalf (§8) — everything else about it is an ordinary task: it is claimed,
  completed, filtered and folded like any other, and a human is simply the worker who takes
  it. "Task t-91 needs a human" is therefore a query (`fields: { parentTaskId: "t-91" }`),
  not a task status. Reserved `orchid.*` types are excluded from unfiltered claim selection
  (§13) so an agent polling for work never picks up a question meant for a human. The ask's
  **dispatch metadata** is the server as origin plus the parent's **correlation**, and nothing
  else: the ask joins the parent's **story** without becoming the pipeline's work item —
  outcomes reach a pipeline instance by `pipelineId` (§9), and the ask carries none. That
  shared **story** is also why the ask carries no background field: a UI folds the Log, so the
  parent's input, its claim, earlier asks and their answers and its **code checkpoints** are
  all already in reach of whoever renders the question (§11).
- **Outcome payload = `{ ...task.input, ...agentData }`** validated against the outcome
  event's schema. On validation failure the CLI exits non-zero with the zod error **returned
  to the agent** (task state unchanged, diagnostic event on the bus) so the agent can retry
  with corrected `--data`.
- `maxWorkers` is **dropped for v0** (manual launch: the human is the scheduler). Returns with
  auto-spawn.

**Completion sequence** (`orchid success --task <id> --data '{...}'`; `fail` identical via
`onFail`):

1. `POST /api/tasks/:id/success {data}`. Task not found → error; already terminal → error
   (no double completion). Accepted from **any non-terminal state** (`pending` included —
   claiming is bookkeeping, not a gate).
2. Payload `{ ...task.input, ...data }` validated against the outcome event schema.
   Invalid → 400 + zod error, CLI exits non-zero, task state unchanged (agent retries).
3. Valid → **two events appended atomically**: `orchid.TaskSucceeded { taskId, data }`, then
   the outcome event (e.g. `BranchRebased`) with `causationId` = TaskSucceeded's id, inherited
   `correlationId`, and the task's `pipelineId`.
4. Live bus fans out: task board updates; router delivers the outcome event to the pipeline
   actor. Dead pipeline (post-restart) → events still land, dashboard flags an orphaned
   outcome, CLI still exits 0.
5. Any ask still pending against the task is **abandoned** (failed via its own `onFail`), so a
   human is never left answering a question whose task is already done.

## 7b. Code checkpoints

`--code-checkpoint` on `claim`/`claude` and `success`/`fail` — **default `true` inside a git
repo**, inapplicable outside and inapplicable to system tasks, disable with
`--code-checkpoint=false`. Purpose: UIs get full before/after file contents for a task's changes
without git access.

- **At claim**: CLI captures `baseSha` (HEAD) + already-dirty files (staged/unstaged/untracked)
  with working contents, uploads via multipart HTTP; server stores under the orchid project's
  gitignored **`.changes/<task-id>/before/<path>`** and appends
  `orchid.CodeCheckpointed { taskId, phase: "claim", baseSha, files: [{path, status, ref}] }`.
- **At success/fail**: CLI computes commits `baseSha..HEAD` (`[{sha, message, files}]`) plus
  uncommitted changes; uploads current contents to `.changes/<task-id>/after/<path>`, and for
  files not dirty at claim also uploads the `baseSha` version to `before/` — every changed file
  gets a complete before/after pair. Appends
  `orchid.CodeCheckpointed { taskId, phase, baseSha, commits, files: [{path, status, before, after}] }`.
- The claim's `baseSha` and dirty set are stashed in the worked repository at
  `.orchid/checkpoint-<task-id>.json` (a self-ignoring directory), and recovered from
  `GET /api/tasks/:id/checkpoint` when that is gone. A checkpointing failure is a warning,
  never the command's own failure.
- Events carry **refs only**; the server serves `.changes/` statically at `/changes/...`; UIs
  fold the event, fetch both versions, and diff client-side. `.changes/` is in the template
  `.gitignore`.
- Size-capped uploads: oversized/binary files are skipped with a note in the event.

## 8. Agent sessions

- **Manual-first launch.** Dispatch marks a task pending; the dashboard/`orchid tasks` list it
  with a copyable prompt and the `orchid claude <task-id>` command.
- `orchid claude <task-id>` = claim + exec the interactive `claude` CLI with a generated prompt
  (task prompt + input + reporting instructions). `orchid claim <task-id>` supports
  bring-your-own-session.
- **An ask is a task.** `orchid ask --task <id> --q <key>="question" [--q …]` has
  the server dispatch the built-in ask task against `<id>`, then long-polls its outcome; the
  answers print to stdout and the same session continues. Several `--q` flags pose several
  questions in one ask — one form for the human, one round trip for the agent. A question whose
  wording depends on an earlier answer is simply a later ask.
  **Resumable**: if the tool call times out, `orchid wait <ask-id>` resumes the poll without
  re-asking (the generated prompt instructs agents to do this).
- The agent never dispatches a task itself — `orchid ask` is a fixed endpoint, so the
  agent-facing CLI stays as narrow as it is today (§13).
- Humans answer by completing the ask like any other task: the dashboard's answer form, or
  `orchid answer <ask-id> --<key> "answer"` as sugar over `orchid success`.
- **Worker-loop pattern** (documented example, no new machinery): a human starts one claude
  session with `/loop 1m` that each iteration runs `orchid claim` (git-context filtered),
  spawns a subagent to do the claimed work, relays `ask`/`wait` answers to it, and reports
  `success`/`fail`. The stepping stone between manual launch and future auto-spawn.

## 9. Pipelines

Plain xstate v5 machines wrapped in an envelope. `definePipeline` hands the author a wrapped
xstate `setup` — the same `types`/`actions` surface, except each named action also receives a
`tasks` registry (and an `emit`) alongside `context`/`event`:

```ts
export const finishBranch = definePipeline({
  name: "finishBranch",
  trigger: BranchImplemented, // an event() definition
  input: (e) => ({ repo: e.payload.repo, branch: e.payload.branch }),
  machine: (setup) => setup({
    actions: {
      // `tasks` is `config.tasks` bound to this action's scope — the dispatch is stamped
      dispatchRebase: ({ context, tasks }) => tasks.rebase(context),
    },
  }).createMachine({ /* ... */ }),
});
```

- One actor spawned per trigger event; fresh `pipelineId`.
- Any event carrying that `pipelineId` is forwarded into the actor as an xstate event
  (`type` = event name, payload spread in), with the delivered event's id attached as
  `causationId`.
- Correlation outward is automatic: the router seeds `pipelineId`/`correlationId`/`origin` into
  the actor at spawn and attaches `causationId` per delivered event; the injected `tasks`/`emit`
  read those and stamp every dispatch/emit. Only **named** actions get the injection — inline
  actions written in `createMachine` states get just xstate's `{ context, event }`.

## 10. Feeders

```ts
export const githubWatcher = defineFeeder({
  name: "githubWatcher",
  start: async ({ emit, events, signal }) => {
    /* poll, webhook, anything */
  },
});
```

- Imperative contract; `events.read({ types })` gives **history access** so a feeder rebuilds
  internal state (e.g. dedup seen-sets) the event-sourced way before going live.
- Orchid restarts crashed feeders with backoff and emits a `FeederCrashed` diagnostic.
- **Decomposed mode**: the same feeder file runs standalone with an HTTP-backed context
  (`emit` → `POST /api/events`, `events.read` → history/SSE endpoints):
  `orchid feeder ./feeders/githubWatcher.ts --server http://localhost:1234`.

## 11. UIs & dashboard

- **Read path — client-side projection**: the server exposes the log as one SSE firehose
  (history from position 0, then live). React apps fold it with a pure reducer:
  `useProjection(reducer, init)` from `event-orchid/react`.
- **Write path — generic emit**: `POST /api/events` accepts any event whose type is in the
  registry and whose payload validates; `useOrchid().emit(...)` wraps it. Events are
  origin-tagged (`origin: "ui:issues"`). No auth in v0 (localhost tool).
- **Serving (composability principle)**: UIs declared in `config.ui` are served by
  `orchid start` **in-process via Vite middleware mode** on their configured ports, each
  wrapped for failure isolation (a broken UI degrades to "that URL is down", never crashes
  orchid; UI code itself runs in the browser). Undeclared UIs run standalone with their own
  Vite, pointing at the server via `VITE_ORCHID_URL` (default `http://localhost:1234`).
- **Dashboard = a UI like any other — literally a `ui` config entry.** No special `dashboard`
  key: `{ port: 1235, entrypoint: "event-orchid/dashboard" }`. Entrypoints are resolved as
  package specifiers (into `node_modules`) or relative paths (into the repo) by one shared
  serving path; the dashboard ships as source in the `event-orchid` package with its deps
  declared there. No publish-time build step. Templates include the entry by default; delete
  the line to run without it. Views: task board (claim commands, copyable prompts, answer
  boxes), pipeline instances with current machine state, feeder health, live event log. It
  uses the same `useProjection` + `emit` primitives (dogfooding).

## 12. Config

Plain object, no wrapper function:

```ts
import type { OrchidConfig } from "event-orchid";

export default {
  port: 1234,
  db:
    process.env.DATABASE_URL ??
    "postgres://orchid:orchid@localhost:5432/orchid",
  events, // record of event() definitions — the validation registry
  tasks, // record of task() definitions
  pipelines: [finishBranch],
  feeders: [githubWatcher],
  ui: [
    { port: 1235, entrypoint: "event-orchid/dashboard" }, // the dashboard is just a ui entry
    { port: 1236, entrypoint: "./ui/issues" },
  ],
} satisfies OrchidConfig;
```

`satisfies` (not annotation) so literal types stay narrow.

## 13. CLI surface

The CLI is **agent-reachable surface** — every command must be safe for an agent to see.
No generic `orchid emit` in v0 for exactly that reason (agents could fake outcomes).

```
orchid create <name> [--template=minimal|dev-workflow]   scaffold (default: minimal)
orchid start                                             run the composed server
orchid feeder <path> [--server url]                      run a feeder standalone

# agent-facing (HTTP to config.port)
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

**Task selection**: with no id, `claim`/`claude` take the oldest pending task (FIFO) whose type
is not reserved — `orchid.*` types (today just `orchid.ask`) are work for a human, so taking one
means naming it. `--type` filters by the task's key in the config `tasks` registry; any other
flag is a generic equality filter on task input fields. Selection + claim are one atomic
server-side request (`POST /api/tasks/claim`) so concurrent claims can't race. `orchid tasks`
accepts the same filters and hides nothing.

**Git context inference**: inside a git repository, `claim`/`claude` infer `owner`/`repo`
(origin remote) and `branch` (current branch) as filters. Explicit flags conflicting with
inferred values are a hard error (no silent override). Inferred filters only exclude tasks
whose input declares the field with a different value (strict for explicit flags), so task
types without repo fields still match.

HTTP API (v0): `GET /api/events/stream` (SSE, history+live), `POST /api/events`
(registry-validated), task endpoints backing the CLI commands (incl. atomic
`POST /api/tasks/claim` and multipart checkpoint upload), `/changes/...` statics
(checkpointed file contents), dashboard via the UI serving path.

## 14. Templates

Both live in `templates/`, bundled into the package:

- **`minimal` (default)**: timer feeder emitting `Tick`, one agent task, a two-state pipeline,
  tiny UI, postgres compose. Zero external setup; runs immediately.
- **`dev-workflow`**: the product story. Events (`IssueReady`, `BranchImplemented`,
  `BranchRebased`, `LintPassed/Failed`, `TestsPassed/Failed`, `ReadyForReview`,
  `PipelineFailed`); `implementBranch`/`rebase`/`lint`/`test`
  tasks; the `finishBranch` pipeline from the
  sketch; `githubWatcher` feeder (polls issues labeled "orchid" via `gh`/`GITHUB_TOKEN`,
  seen-set rebuilt from history); `ui/issues` React app; README with the golden path
  (label issue → claim → `orchid claude` → answer asks → ready for review).

## 15. Testing

Vitest, two tiers:

- **Unit** (no I/O): envelope/validation, payload merge, task-lifecycle fold, pipeline router
  (trigger spawn + pipelineId forwarding, in-memory actors), feeder restart/backoff, scope-bound
  task dispatch.
- **Integration**: real Postgres via `docker compose up -d` — event store, replay-then-live
  streams, and the full HTTP path (dispatch → claim → ask → answer → success) exercised
  through the actual built CLI binary against a running test server.

## 16. Out of scope for v0 (explicit)

Event schema versioning · auto-spawn agents & `maxWorkers` · checkpointed subscriptions ·
pipeline restart recovery (softened later by §7's lifecycle events) · auth on the HTTP API ·
`orchid emit` · migrations tooling · SSR UIs.

## 17. Build order

1. **Core**: event store + envelope + `event()` + live bus + replay reader.
2. **Tasks**: `task()`, lifecycle fold, task dispatch + runtime install.
3. **Pipelines**: `definePipeline`, trigger spawning, pipelineId routing.
4. **HTTP + CLI**: server, SSE firehose, generic emit endpoint, agent commands
   (claim/ask/wait/success/fail/answer/tasks), blocking-ask long-poll, code checkpoints
   (multipart upload, `.changes/` storage + `/changes/` statics, `orchid.CodeCheckpointed`).
5. **Feeders**: `defineFeeder`, in-process hosting, standalone runner (HTTP context).
6. **Client + dashboard**: `event-orchid/react` (`useProjection`, `useOrchid`), in-process
   Vite serving of config-declared UIs, dashboard as a package-shipped UI entrypoint
   (`event-orchid/dashboard`) on the same path.
7. **Create + templates**: scaffolding, `minimal`, `dev-workflow`.
8. **Polish**: docs, README golden paths, npm publish (+ file adoption request for the
   abandoned `orchid` name in parallel; rename later is cheap at 0.x).
