# Stelis reference

For a quick introduction and setup, start with the [README](README.md).

A general-purpose event-sourcing orchestration framework. One append-only log of
events in Postgres, handlers and workflows that react to them by dispatching work, and
MCP tools for agent sessions and a CLI for scripts and human operators. A worker can
be an agent session, a script, or a human.

The core knows nothing about AI agents or GitHub. Events, tasks, workflows and
projections are generic building blocks, and an agent session is one kind of external
worker taking tasks off the board.

## Install

The package is `stelisjs`; the command it installs is `stelis`.

```bash
npm install -g stelisjs     # or: pnpm add -g stelisjs
stelis --version
```

The global CLI scaffolds projects and provides script and operator commands from any
checkout. A scaffolded project also depends on `stelisjs`, so `pnpm stelis …` inside it
runs that project's pinned version. Agent sessions connect to the running server
through MCP and need no `stelis` binary on their PATH.

## Create a project

```bash
stelis create my-project
cd my-project
pnpm install
docker compose up -d                      # postgres, for the event log
pnpm stelis start
```

```
stelis server    http://localhost:1234    (api + sse firehose + mcp)
dashboard        http://localhost:1235
notes            http://localhost:1236
```

Node >= 24 and Docker (or a Postgres of your own) are all it needs. `stelis create` copies
a template bundled in the package into a new directory, and the project's own README walks
through what it declares and how the loop runs.

For a cookbook with a recipe and pantry assistant:

```bash
stelis create my-cookbook --template cookbook
```

The `cookbook` template includes a magazine-style reader, an ingredient index,
and one assistant that calls workflows for recipe editing and pantry tracking.
The ingredient index is derived from saved recipes and pantry stock. It has English and Croatian
interface text, defaults to English, and saves language changes as events.
Bot sessions require an installed, authenticated Claude CLI. See the
[template README](templates/cookbook/README.md) for setup and examples.

## Seed data

Set `seedData` to a list of events to insert when `stelis start` finds an empty event store:

```ts
// seedData.ts
import { DynamicBotCreated } from "stelisjs";
import { LanguageChanged } from "./events/events.ts";

export const seedData = [
  LanguageChanged.create({ language: "en" }),
  {
    ...DynamicBotCreated.create({
      id: "cookbook",
      name: "Guesteau",
      template: "claude",
      config: { model: "claude-sonnet-5" },
      avatar: "orbit",
      newSessionPrompt: "Manage recipes and pantry stock. Reply in {{languageCode}}.",
    }),
    streamId: "dynamic-bot:cookbook",
  },
];

// config.ts
import { seedData } from "./seedData.ts";
// Add `seedData` to the exported config, and register its events and bot templates.
```

Each entry is an ordinary `{ type, payload }` event, optionally with a `streamId`.
Event definitions' `.create()` methods construct these entries, or you can write them
as objects. Dynamic bot events use `dynamic-bot:<id>` and trigger events use `triggers`,
so later edits use the same versioned stream.

Stelis validates event payloads and inserts the list in order, in one transaction,
before the API and participants start. A failure rolls back the entire list and stops
startup. Concurrent starts cannot insert the list twice. Events have origin `seedData`
and are replayed as history without triggering handlers or workflows.

Any existing event or command skips the list. Restarts preserve saved bot edits;
changing `seedData.ts` does not update an existing store. Omitting `seedData` or using `[]`
adds no events.

## The two-verb contract

Every participant does the same two things: fold the log into state, send commands. A
command is a request for exactly one handler, which folds the same log, decides, and emits
the events that record what happened. `emit` is for a participant that is itself the source
of a fact: a clock ticking, an upload landing, a worker reporting an outcome.

| Participant         | Runs             | Reads via             | Writes via                |
| ------------------- | ---------------- | --------------------- | ------------------------- |
| Handler / Workflow  | stelis process   | `fold`                | `emit`, task dispatch     |
| Agent (task worker) | external process | generated prompt      | MCP task tools            |
| UI / Dashboard      | browser          | `useProjection` (SSE) | `send()` (HTTP)           |
| Script              | external process | `readEvents`          | `send()`, `emit()` (HTTP) |

The config composes, and every piece of it decomposes. Anything declared in `config.ts` is
hosted by `stelis start`; anything not declared can run standalone against the server's
HTTP API using the same contract. A UI runs under its own Vite pointed at
`VITE_STELIS_URL`, and the dashboard is a `ui` config entry like any other, with no
privileged access.

## Requirements

- Node ≥ 24, enforced through `engines`. Config is TypeScript loaded by Node's native
  type stripping, so it must be erasable syntax. A plain `config.js` works on any
  supported Node.
- Postgres. The templates ship a `docker-compose.yml` with one.

## What runs where

A project is Node code and browser code in one repository, and which entry point an import
names decides whether it can be bundled:

| Import               | Runs      | Holds                                                                                                |
| -------------------- | --------- | ---------------------------------------------------------------------------------------------------- |
| `stelisjs`           | Node only | the server, event store, config loader, `send` / `emit` / `readEvents`                               |
| `stelisjs/events`    | anywhere  | `event()`, `command()`, `EventDef`, `CommandDef`, `Envelope`, the registries' own import             |
| `stelisjs/react`     | browser   | `useProjection`, `useStelis`, `Chat`, `SessionTerminal`, and the system event definitions a UI folds |
| `stelisjs/testing`   | anywhere  | `testLog()`, for folding a projection in a test                                                      |
| `stelisjs/dashboard` | browser   | the built-in UI, named as a `ui` entrypoint                                                          |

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
  workflows: [issueFlow], // imperative handlers whose awaited steps are runs; concurrency.limit caps instances
  emitFromUi: false, // a browser writes through send() alone
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/issues" },
  ],
} satisfies StelisConfig;
```

`port`, `db` and `events` are the whole requirement; a project declaring nothing else is a
log with an HTTP API in front of it. Every other key adds a participant and can be deleted
on its own, in any combination: no workflows, no bots, no UI.
`StelisConfig` marks which is which, and is the thing to read when the question is what a
key accepts.

`stelis start` is one Node process: event store, live bus, the workflow and handler
router, task fold, HTTP API, and a Vite dev server per UI entry. The schema is created on
first start.

### Plugins

A plugin is a Stelis config with a `name`. Import its `config.ts` and add it to
`plugins`. The host merges its events, commands, handlers, workflows, tasks, bots,
dynamic bot templates, MCP tools, UIs, and seed data into the same runtime.
The host owns `db`, `port`, `emitFromUi`, and `secretManager`; these fields do not belong in
plugin configs.

```ts
import type { StelisConfig } from "stelisjs";
import discord from "stelisjs/plugins/discord";
import * as events from "./events/events.ts";

export default {
  db: process.env.DATABASE_URL!,
  events,
  plugins: [discord],
} satisfies StelisConfig;
```

For a local plugin, default-export a `StelisPlugin` or use `definePlugin`:

```ts
// plugins/notifications/config.ts
import { defineHandler, definePlugin } from "stelisjs";
import { command, event } from "stelisjs/events";
import { z } from "zod";

export const Published = event("notifications.Published", z.object({ text: z.string() }));
export const Publish = command("notifications.Publish", z.object({ text: z.string() }));

export default definePlugin({
  name: "notifications",
  events: { Published },
  commands: { Publish },
  handlers: [
    defineHandler({
      trigger: Publish,
      async handler({ payload }, { emit }) {
        await emit(Published.create(payload));
      },
    }),
  ],
});
```

Import that default with `import notifications from "./plugins/notifications/config.ts"`
and set `plugins: [notifications]` in the host. Every event and command a plugin
declares must use `pluginName.Type`, including names passed to `event()` and
`command()`. The loader checks names without changing definitions, so `create()`,
`is()`, triggers, task outcomes, and bot tool references keep their meaning.
Host event and command names remain as declared.

Plugins may contain their own `plugins` arrays. The host's entries come first,
followed by plugins in array order, with nested plugins before their parent.
Seed data follows the same order and is inserted only when the shared log is empty.
Duplicate plugin names, dependency cycles, and conflicting registrations fail loading.
No plugin overrides another plugin or the host. Names are checked across the merged
registries, including the rule that each command has exactly one handler or workflow.
Hosts can use plugin commands as bot tools and react to plugin events with their own handlers.

Task keys, workflow names, bot IDs, dynamic bot template names, and trigger template
names are not rewritten. Give them a plugin prefix too when they need to be unique.
Relative paths still resolve from the host project. For plugin-local files, build
absolute paths with `fileURLToPath(new URL("./file.ts", import.meta.url))`.

A plugin declares its settings event with `userSettings`. The event's Zod object schema
defines the settings form, and each save appends that event to the event store.
Register the same event in the plugin's `events`:

```ts
const SettingsChanged = event(
  "notifications.SettingsChanged",
  z.object({
    token: z.string().trim().min(1).meta({ title: "Bot token", writeOnly: true }),
    enabled: z.boolean().default(true),
  }),
);

export default definePlugin({
  name: "notifications",
  description: "Send notifications to your team",
  icon: "https://example.com/notifications.svg",
  events: { SettingsChanged },
  userSettings: SettingsChanged,
});
```

Handlers and workflows read settings through their context's `fold`:

```ts
const settings = await context.fold<z.infer<typeof SettingsChanged.schema> | undefined>(
  (current, event) => (SettingsChanged.is(event) ? event.payload : current),
  undefined,
  { types: [SettingsChanged] },
);
```

The latest settings event supplies the saved values, including after a restart. Events
appended by other participants are read the same way. Each save records a full settings
payload; plugin code can also react to that event with a handler or workflow.

Optional `description` and `icon` fields appear in the Plugins list. `icon` is an image
URL or data URL; a missing or unavailable icon falls back to the plugin's initial.

Click the Stelis icon and open **Settings**. Its sidebar lists settings sections; the
**Plugins** section shows every installed plugin, and selecting one opens its form. The form
uses schema titles, descriptions, defaults, required fields, enums, and number constraints.
Objects and other complex fields use JSON inputs. The server validates each save with the
original Zod schema, including refinements. Mark secret fields with `.meta({ writeOnly: true })`
or `.meta({ format: "password" })` to mask string inputs and omit stored values from settings
API responses. Leave a saved secret blank to retain it in the next settings event.
Masking does not redact the stored event or generic event-log access; a
[`secret()`](#secret-references) field keeps its value out of the log.
Nested plugins appear in the same settings list.

Long-running listeners are workflows triggered by `Started` (imported from `stelisjs`).
Stelis appends `stelis.Started` on every boot after Participants are ready; replaying
previous startup events does not trigger workflows. A listener waits on `context.signal`
and releases its resources in `finally`. Shutdown aborts active workflows and handlers,
then awaits their completion before closing the log. Workflows must respond to cancellation;
shutdown waits for them. Interrupted instances are abandoned, without success or failure events.

The bundled [Discord plugin](plugins/discord/README.md) sends channel messages and
receives DMs and server messages, including attachments, through the `discord.listenForMessages` workflow. The cookbook includes it
in its `plugins` array. Save the bot token in **Settings > Plugins > discord** and restart
Stelis, or set `DISCORD_BOT_TOKEN`. Enable Message Content Intent in Discord's developer portal
to receive message content.

### The event registry

A project's `events/events.ts` declares its payload shapes once, and everything that reads
or writes the log derives from it: workflows and scripts under Node, projections in the
browser.

```ts
import { event } from "stelisjs/events";
import { z } from "zod";

export const Tick = event("Tick", z.object({ n: z.number() }));
```

`config.ts` hands the module to stelis whole, so the module's value exports _are_ the registry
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

### Secret references

`secret(key)` declares a string field whose value lives outside the log, in
`secretManager[key]`. It is imported from `stelisjs/events` beside `event` and `command`,
and chains like any `z.string()`:

```ts
import { command, event, secret } from "stelisjs/events";

export const ConnectDiscord = command(
  "ConnectDiscord",
  z.object({ guildId: z.string(), token: secret("discord.token").trim().min(1) }),
);

export const SupplierAdded = event(
  "SupplierAdded",
  z.object({ name: z.string(), apiKey: secret("supplier.apiKey").optional() }),
);
```

The config supplies each key's `get`, and a `set` if Stelis may store new values:

```ts
export default {
  // ...
  secretManager: {
    "discord.token": {
      get: async ({ version }) => vault.read("discord.token", version),
      set: async (value) => ({ version: await vault.write("discord.token", value) }),
    },
  },
} satisfies StelisConfig;
```

A caller writes the value itself, as for any string field:

```ts
await send(ConnectDiscord.create({ guildId: "123", token: "MTA4...xyz" }));
```

The append validates the payload, then calls `set` with the parsed string and logs
`{ secretRef: "discord.token", version }` with the version `set` returns. Every event in a
batch is validated before any `set` runs. `set` may return a version that already holds the
same value, so a handler re-emitting a secret it received logs the same reference:

```ts
async function writeSecret(name: string, value: string) {
  const versions = await vault.versions(name);
  const existing = versions.indexOf(value);
  return existing === -1 ? vault.append(name, value) : existing + 1;
}
```

Handlers and workflows read the string `get` returns; for a reference without a `version`,
`get` decides which. Each read checks the string against the secret field's own schema, so a
`get` that throws, or returns a string that field refuses, fails that read. The rest of the
payload is read as stored. The HTTP API, the live stream and UIs see the reference.

A `fold` reducer sees the reference too, as a UI's `useProjection` does. `fold` then replaces
each reference the returned state still holds, in arrays, plain objects and maps, with its
value checked by the field's schema. A reference the state dropped is never fetched, so
reading the latest token calls `get` once however many versions the log holds:

```ts
const token = await fold((latest, e) => (SettingsChanged.is(e) ? e.payload.token : latest), "");
```

In-process code may also append the reference itself, `{ secretRef: key, version? }`, in a
field declared with that key; the append validates the value it resolves to. A payload from
the HTTP API, an MCP tool call, a saved trigger's dispatch or the plugin settings form takes
only the value: one naming a stored reference is refused. An object shaped like a reference
anywhere else is ordinary data.

`secret()` fields may sit in objects, arrays, records, and optional, nullable or default
fields. One inside a union, a pipe, a tuple or a recursive schema fails config loading.
A value is never stored in the log: an append that writes one to a key with no `set` in
`secretManager` is refused, and `stelis start` warns about each key with no entry. A
`secret()` field is `writeOnly`, so a settings form masks it.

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
in one sees the emit of the one before. `emit`, `send`, and `tasks` carry the command's lineage. A
handler has no name and no instance: nothing lists it, and a throw before its first append answers the
command with `stelis.CommandRejected { commandId, command, reason }`, so a refused request
is never silent. A [workflow](#workflows) names a command as its `trigger` too, for a
request whose answer is steps rather than one decision.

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
envelope the handler appended. `pending` comes back as a `202` only once a handler or
workflow is still running after 25 seconds; the command is in the log either way.

Projections never meet a command unless they ask. `useProjection`, `readEvents`,
`GET /api/events` and the stream all default to events; `kinds: ["event", "command"]`
opts in, which is what the dashboard does.

`emitFromUi: false` in config makes `POST /api/events` refuse a browser with a message
naming `send`, so a UI's one write path is a command; scripts and workers are unaffected.

### Scheduled workflows

Import `cron` from Stelis and use it as a workflow trigger. Stelis owns the timer and
starts the handler at each matching minute:

```ts
import { cron, defineWorkflow } from "stelisjs";

export const refreshFeed = defineWorkflow({
  name: "refreshFeed",
  trigger: cron("*/5 * * * *"),
  handler: async (tick, { execute }) => {
    await execute({ command: "node scripts/refresh-feed.ts" });
  },
});

// config.ts
workflows: [refreshFeed],
```

The handler can call functions, fold the log, emit events, send commands, or run
processes with `execute`. A scheduled workflow uses the same concurrency rules and
instance history as any other workflow. The default `concurrency: { limit: 1 }` queues ticks
while a previous instance is running.

`cron(expression)` validates five numeric fields: minute, hour, day of month, month,
and day of week. It accepts `*`, ranges, steps, and lists, in the server's local time.
Invalid expressions and expressions that never match a date fail during config loading.

Each tick records `stelis.CronTriggered` with `workflow`, `expression`, and `scheduledAt`,
an ISO timestamp. The handler receives that event, and its appends and steps carry the
tick's lineage. Stelis starts timers after the workflow router has replayed history.
Historical ticks and missed minutes while the server was down do not start instances.
Shutdown cancels timers and aborts active workflows.

The dashboard's workflows tab lists each workflow's trigger, next scheduled time,
concurrency limit, and instance counts. Expand a workflow to inspect its instances and
open their events. Processes started with `execute` have terminals and recorded logs on
the runs tab.

### Workflows

Handlers and workflows can send commands through `context.send(command)`, which
returns the appended command. Use `context.send(command, { await: true })` to wait
for its handler's outcome. It uses the local router and preserves causation and
correlation. Waiting returns `pending` on shutdown or if no local handler or workflow
handles the command; sending after cancellation throws.

A `workflows` entry reacts to an event, a command, or a cron schedule, written as plain code rather than a
state machine: an async handler per trigger, each `await execute(...)` in it spawning a
shell command as a full run on the board.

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

A workflow accepts one trigger or an array of events, commands, and cron schedules.
All triggers share the workflow's concurrency policy:

```ts
defineWorkflow({
  name: "discord.listenForMessages",
  trigger: [Started, SettingsChanged],
  concurrency: { limit: 1, onOverlap: "restart" },
  async handler(event, context) {
    // Read the latest settings. Listen until context.signal aborts,
    // then close the connection before returning.
  },
});
```

The default is `concurrency: { limit: 1, onOverlap: "queue" }`. Once all slots are
occupied, `onOverlap` determines what happens to the next trigger:

- `"queue"` holds it in memory, in log order, until a slot is free.
- `"ignore"` drops the new trigger without creating an instance.
- `"restart"` aborts the current instance, awaits its handler's cleanup, and starts
  a replacement. Only the latest pending trigger survives events arriving during
  cleanup. This policy requires `limit: 1`.

Set a larger `concurrency.limit` to allow parallel instances, or `Infinity` for no
limit. Cancellation is cooperative: handlers must respond to `context.signal` and
await resource cleanup before returning. An instance aborted by `restart` records
`stelis.WorkflowCancelled`. Ignored and superseded triggers leave nothing in the log
except a `stelis.CommandRejected` for a command trigger. Command callers receive a
rejected or failed outcome instead of waiting indefinitely.
A process restart drops queued triggers and abandons running instances. Historical
triggers do not start new work. Workflow tools must have exactly one command trigger.

Every step is a run of the reserved `stelis.workflow.step` type: dispatched with the
instance's lineage, claimed under `step:<taskId>`, spawned in a PTY with `STELIS_URL`,
`STELIS_TASK_ID` and `STELIS_CORRELATION_ID` in its environment and `stelis` on its PATH,
and on the dashboard
with its terminal and recorded log. Without a `result` schema the exit code is the
outcome: 0 succeeds with `{ exitCode }`, anything else fails and the
await rejects with a `WorkflowStepFailure` carrying the fail data, to catch and branch on
or to let fail the instance. With a `result` schema, the process explicitly reports its
outcome. An agent calls `stelis_success` through MCP with its `taskId` and `data`, such
as `{"planMarkdown": "…"}`. A script can report the same result with:

```sh
stelis success --task "$STELIS_TASK_ID" --data '{"planMarkdown": "…"}'
```

Every completion is validated against the result schema. A malformed report returns
the Zod issues for correction; exiting without reporting fails the step. The await
resolves with the reported data, typed from the shape.

`command` is one shell string, or a function of `{ taskId }` where the prompt needs the id
spliced in before the step exists anywhere else. The function may return its string directly
or through a promise. The host mints the task id, resolves `command`, then resolves `reopen`
when present. It dispatches and spawns only after both have resolved. A throw or rejected
promise rejects `execute` without putting a step on the board. Cancellation or shutdown while
a function is pending also prevents dispatch and spawn. Its unfinished work may continue, but
the host ignores its result. No `stelis claim`: the host claims before it spawns.
The handler also gets
`emit` and `tasks` (lineage-bound like a handler's), so a workflow announces its own events and
dispatches declared tasks under `workflow:<name>`, and [`fold`](#the-command-registry) to read
the log before a step.

`reopen` in an `execute` brings the finished step back at a prompt. It accepts one shell string
or a function of `{ taskId }`, such as `claude --resume` against the session id assigned by
`command`. Like a `command` function, it may return a promise. Stelis resolves it once during
step preparation and records the string with the step. The run's reopen button later spawns
that recorded string in the step's own terminal and cwd, including after pruning or a restart.
The callback does not run again. The step's outcome is recorded by then, so the reopened process
works nothing.

Instances live only in memory: a restart abandons one mid-await and the dashboard flags it,
while every finished step stays on the log, and an interrupted step is failed rather than
released. `GET /api/workflows` lists them. Reach for a [handler](#the-command-registry)
when a command is one decision and an emit, a workflow when the flow is a straight line
passing data between steps. Like the other PTY hosts, `workflows` needs the optional
`node-pty`.

#### Task logs

A terminal's scrollback lives in the process that spawned it, so a restart takes it. What
a run wrote is also recorded in Postgres as it writes it, in a `task_logs` table
`stelis start` creates beside `events`:

| column       |                                               |
| ------------ | --------------------------------------------- |
| `id`         | `bigserial`, write order, which is read order |
| `task_id`    | the task the run worked                       |
| `chunk`      | raw terminal output, escape sequences and all |
| `created_at` | when the chunk was written                    |

This is not the event log: no envelope, no type, nothing folds it. Terminal output is not
a fact anyone replays, so it is stored as diagnostics.

A PTY gives the program one tty, so stdout and stderr arrive interleaved exactly as the
terminal showed them; there is no separate stderr to read. Recorded around that output are
the echo of the command line the host built, prefixed `$ `, and at the end
`[stelis] workflow step exited with code N`. Without
that last line a log that stops mid-output cannot say whether the work stopped or the
recording did.

Read it back three ways:

```sh
stelis logs <task-id>            # the raw output, as the run wrote it
stelis logs <task-id> --plain    # escape sequences stripped, for a pipe or a file
```

```
GET /api/logs                    # { logs: [...] }, which tasks have one, newest first
GET /api/logs?task=fc754         # narrowed by task id substring, case-insensitive
GET /api/logs/entries             # timestamped output across runs, 200 entries per page
GET /api/tasks/:id/logs          # { chunks: [...] }, one task's log, in write order
```

The dashboard opens on **Timeline**, with one row per Run, Command and Event.
The Type column identifies a Command, Event or Task run. Each row names its subject and
outcome, such as `Task "rebase" succeeded` or `Run "node scripts/summarize.ts" succeeded`.
Workflow Runs show the actual shell command, workflow name and triggering Command or Event.
Trigger links come from recorded Causation, never from adjacency or a shared Correlation alone.
A Run stays at its start time and shows its completion time separately from later output.

Rows show the time, type and named action or outcome. Selecting a row opens a right-side
drawer with separate sections for timing and context, payload or input and outcome,
recorded logs, and event references. JSON uses syntax highlighting. Close the drawer with
its close button or Escape to return focus to the selected row.
Each Event appears once in the timeline. References to triggering, causing or related
Events scroll to and highlight that row, and display its details in the drawer. Related
Runs work the same way. The timeline has no filters and always orders all rows newest
first. New rows wait behind a bar that shows how many arrived; the table changes only
when **Show now** is selected.

Each selected Run loads its latest 200 output chunks into one text block. **Load earlier
log** adds earlier output to that same block.
Logs refresh while the Run is selected, including output written after a Run finishes.

Output timestamps are database recording times after buffering. They can trail what the
process printed. Events retain their own timestamps, Log positions and Causation
links, and the original output remains unchanged in storage. The read API accepts repeated
exact `task` IDs and either a `before` or `after` bigint ID cursor, returning
`{ entries: [{ id, taskId, chunk, recordedAt }], hasMore, available }`. Initial and `before`
pages use descending ID order; `after` pages use ascending ID order.

In the dashboard, the logs tab lists every recorded log with a filter box that narrows by
task id. It matches a substring, because the tail of a uuid is what a reader actually has.
Each row carries the task's type and status where the board still knows them, the size and
when it was last written; opening one shows the log as text. An expanded task row shows the
same thing where its terminal was, once the run is gone. The tab is the one that always
works: a task row needs `claimedBy` to still name a run, and a run pruned from memory has
none, whereas the tab reads the table itself. Its filtering is server-side because the
index is capped at 200 tasks, so a filter has to reach the whole table.

A terminal in the dashboard is always a live PTY, something to type into. A recording never
is. It is a table's contents, shown as text. `plainText`, exported from
`stelisjs/react`, does that flattening, and a UI of your own can use it on
`GET /api/tasks/:id/logs` the same way: escape sequences dropped and carriage-return
overwrites resolved, so a spinner reads as `100%` rather than as forty frames of nothing.
The stored chunks are untouched, and `stelis logs` without `--plain` hands them over as
written, for piping into something that does interpret them.

Writes are buffered and flushed every 250ms, so a read racing a live run trails it by a
flush, and an opened log is fetched once rather than tailed. A read is a task's whole log in
one response, with no paging. Nothing is pruned either: logs are kept until something deletes
them, and `delete from task_logs where created_at < now() - interval '30 days'` is a cron job
away if that is not what a project wants. A database that cannot be written to costs the log,
never the run: the failure is warned about, the oldest buffered output is dropped, and the
run continues.

### Bots

A `bots` entry is a chat participant a project declares. Its required `id` stays fixed across
renames and restarts; `name` is display text. A bot has session state, a prompt, shell commands
that start and reopen sessions, and a list of commands and workflows it may call as tools.
A message sent to a bot over the HTTP API runs a session; an agent replies with
`stelis_say` through MCP, and the sender reads the reply through the Chat API.
Every message in both directions is an event in the log, so a chat is a fold and
the timeline shows it like anything else. A bot session is a process the project
defines, the way a workflow step is, and Stelis only hosts it.

```ts
import { defineBot, shellQuote, type StelisConfig } from "stelisjs";

// Absolute path because the session runs in ../the-repo. See MCP agent tools below.
const mcpConfig = shellQuote(`${import.meta.dirname}/.mcp.json`);
const agentTools = `--mcp-config ${mcpConfig} --strict-mcp-config --allowedTools "Read,mcp__stelis"`;

const helper = defineBot({
  id: "helper",
  name: "helper",
  state: (session) => ({
    recentMessages: session.getMessages({ withinMs: 10 * 60_000 }),
    pendingMessages: session.getPendingMessages(),
    model: "sonnet",
  }),
  newSessionPrompt: (state) => `You are the release helper for the-repo. Be terse. Never guess a branch name.

Recent chat messages and pending requests: ${state.recentMessages.toString()}`,
  reopenedSessionPrompt: (state) => `New user messages: ${state.pendingMessages.toString()}`,
  cwd: "../the-repo",
  newSession: ({ taskId, prompt }, state) =>
    `claude --model ${state.model} --session-id ${taskId} ${agentTools} ${shellQuote(prompt)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: ({ sessions, prompt }, state) =>
      `claude --model ${state.model} --resume ${sessions[0]} ${agentTools} ${shellQuote(prompt)}`,
  },
  mcpTools: [issueFlow, rebaseFlow],
});

// config.ts
bots: [helper],
mcp: { tools: [issueFlow, rebaseFlow] },
```

#### Chat attachments

The chat composer accepts files from its picker or a drop onto the composer, including
messages with no text. Failed sends keep the draft and selected files. Each message shows
file downloads, including messages queued for a busy bot.

`POST /api/chats/:id/messages` accepts JSON `{ content }` or multipart form data with a
`content` field and file parts. For example:

```sh
curl -F 'content=Read this document' -F 'files=@notes.txt' \
  http://localhost:1234/api/chats/CHAT_ID/messages
```

The defaults are five files per message and 25 MiB per file. Configure them on the host:

```ts
uploads: {
  dir: ".stelis/uploads", // relative to the project root, or an absolute path
  maxFileSize: 25 * 1024 * 1024, // bytes per file
  maxFiles: 5,
},
```

`ChatMessageReceived` and `ChatMessageSent` carry the chat's `bot` beside `chatId`, as
`ChatOpened` does, so a trigger's `where` can select one bot's chats.
`ChatMessageReceived` and `ChatMessage` have optional `attachments`, each with an
`attachmentId`, sanitized `filename`, `mediaType`, and byte `size`. The Log stores this
metadata; the upload directory stores the bytes under generated IDs. Downloads at
`GET /api/chats/:id/attachments/:attachmentId` require the attachment to belong to that chat
and always send `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
There are no inline previews or bot-generated uploads.

The [Discord plugin](plugins/discord/README.md#received-attachments) downloads incoming
files during import with these same limits, including attachment-only messages. A trigger
that dispatches `stelis.SendChatMessage` with `attachments: "{{payload.attachments}}"`
hands the array on to the bot; invalid attachment metadata produces a warning and
text-only delivery. Discord's Message Content Intent controls attachment availability as
well as text.
Failed imports record `discord.MessageImportFailed`; history fetches report `failedMessageIds`.

When composing the runtime yourself, both `ChatService` and `BotSessionHost` require an
`attachments: AttachmentStore` option. Pass the same store to `WorkflowRouter` for plugin
imports. Handlers and workflows receive its limits, `write` and `remove` operations through
`context.attachments`; routers without a store still support text-only handlers. `stelis start` does this
with the project root and `config.uploads`.

Back up both Postgres and the upload directory. Restore both before starting Stelis.
After chat replay succeeds, startup deletes unreferenced regular files named as attachment
UUIDs. It leaves other names, directories and symlinks untouched. Give each project its own
upload directory.

Bot-facing attachments also include an absolute `path`, added when rendering the session's
`message`, `history()`, `getPendingMessages()` and `getMessages()`, and in
`stelis_chat_history` and the messages returned by `stelis_say` with `wait: true` or
`GET /api/chats/:id/wait` with a session `taskId`.
The compact JSON from `.toString()` retains attachments. A bot reads these paths with its
own file tools; filesystem paths never enter chat events. Pass prompts through
`shellQuote` when building shell commands.

The default directory is under the project's default bot cwd. A bot with a different `cwd`,
or uploads stored outside it, must configure its runtime to permit reads from the upload
directory. This matters for the template's `--permission-mode dontAsk`.

#### Dynamic bots

Register reusable bot definitions in `dynamicBotTemplates`. Each template declares its
configurable settings as Zod schemas, along with its state, prompts, and session commands.
`defineDynamicBotTemplate` infers the validated config type for callbacks. Inline template
objects are also accepted in `config.ts`.

```ts
import { z } from "zod";
import { defineDynamicBotTemplate, shellQuote } from "stelisjs";

const claudeTemplate = defineDynamicBotTemplate({
  name: "claude",
  configurable: {
    model: z.enum(["fable-5.1", "sonnet-5", "opus-5"]).default("sonnet-5"),
    allowedTools: z.array(z.enum(["Read", "WebSearch"])).default(["Read"]),
  },
  state: (session) => ({
    pendingMessages: session.getPendingMessages(),
    recentMessages: session.getMessages({ withinMs: 5 * 60_000 }),
  }),
  newSessionPrompt: (state) => `Help with these requests: ${state.recentMessages}`,
  reopenedSessionPrompt: (state) => `New requests: ${state.pendingMessages}`,
  newSession: (session, _state, config) =>
    `claude --model ${shellQuote(config.model)} --session-id ${shellQuote(session.taskId)} ` +
    `--allowedTools ${shellQuote(config.allowedTools.join(","))} ${shellQuote(session.prompt)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: (session, _state, config) =>
      `claude --model ${shellQuote(config.model)} --resume ${shellQuote(session.sessions[0]!)} ` +
      `--allowedTools ${shellQuote(config.allowedTools.join(","))} ${shellQuote(session.prompt)}`,
  },
});

// config.ts
dynamicBotTemplates: [claudeTemplate],
```

`state(session, config)` receives validated settings before state resolution. Prompt callbacks
receive `(state, config)`, and both session commands receive `(session, state, config)`.
Zod defaults and transformations apply before any callback runs. Templates use the same
MCP configuration and session completion hooks as static bots. Add the MCP flags from the
bot example above when invoking an agent that needs them.

Create a named instance with `POST /api/bots`:

```json
{
  "name": "researcher",
  "template": "claude",
  "config": { "model": "opus-5", "allowedTools": ["Read", "WebSearch"] }
}
```

The response is `201` with a generated `id` and the saved name, template, and config.
Open its chat with `POST /api/bots/:id/chats`, using the returned ID, then use the usual chat endpoints.
`GET /api/bots` includes dynamic instances; `GET /api/dynamic-bot-templates` returns
`{ templates: [{ name, configurable }] }`, where `configurable` is the input JSON Schema.
Invalid settings or unknown config fields return `400` with validation issues. An unknown
template returns `404`. Display names do not need to be unique.

New bots receive one of 36 avatars at random unless an `avatar` ID is supplied.
`GET /api/bots` includes each dynamic bot's saved settings, avatar ID, and `version`.
Replace a dynamic bot's settings with `PUT /api/bots/:id`, using the same body as
creation plus the `version` returned when the editor loaded the bot. Creation and
updates also return the saved version. A stale version returns `409`; a missing
version returns `400`. Names can be changed; the ID stays fixed so existing chats and
session history remain attached to the bot.
Updates record `stelis.DynamicBotUpdated` and apply to subsequent sessions. Changing
the template starts a fresh session on the next message, including after a restart;
edits within the same template preserve session reuse.

Creation records `stelis.DynamicBotCreated`. At startup, Stelis restores instances from
the log and validates their saved JSON input against the current template. Changes to
template defaults therefore apply to omitted settings on restart. An absent template or
invalid saved config leaves that bot unavailable and produces a startup warning.
Each instance keeps its own settings and uses the template's `mcpTools` and `cwd`.
Dynamic instances receive messages through the Chat API. Static bots and templates can be registered together.

The shared React chat can discover and create these bots:

```tsx
<Chat dynamicBots />
```

Pass `suggestions` to offer app-specific draft messages for the saved bots.
Use `bots` only when supplying chat props for statically configured bots.

`dynamicBots` adds a **New bot** action when templates are available. The form shows
the randomly selected avatar and lets the user choose from all 36 portraits, including simple portraits with plain clothing.
A **Settings** action in a dynamic bot's conversation opens the same form with saved
values. Users can change the avatar, template, prompts, and settings, then save or cancel.
The form's back button returns to the conversation; the close button closes the chat.
A side menu splits the form into **Bot profile** (name, avatar, new session prompt),
**CLI commands** (template, settings, session reuse, and the commands a message runs),
and **Triggers**.
The bot name is editable without changing its chat history. The form reads
schema defaults and renders single-choice dropdowns, multi-select dropdowns with a
checkbox per option, text, numeric, and boolean fields. Complex settings use a JSON field. Server validation errors keep the entered
settings so the user can correct them. Saved bots and their latest API conversations
are restored from the shared event stream, including messages and session status.
Projects only need to register their templates and enable this prop; the form and
conversation handling live in `stelisjs/react`.

Dynamic bots also save `newSessionPrompt` alongside their config, edited as a text area
in the form; reopened sessions use the template's `reopenedSessionPrompt`. A **New session
per message** checkbox controls `withinMs`, the session reopen window: checked saves `0`,
which always starts a fresh session, and unchecked reveals the window in minutes. It is
separate from the history window in `session.getMessages({ withinMs })`. Template string
prompts supply the initial text; templates without string prompts use short generic
defaults in the form. API calls that omit these overrides retain the template's prompt
callbacks, and the API still accepts `reopenedSessionPrompt` per bot.

### Triggers

A trigger reacts to an entry on the log by dispatching a command. Triggers are saved as
one list, apart from any bot; a bot is only one thing a trigger can act on.

```json
{
  "triggers": [
    {
      "id": "0192…",
      "on": { "kind": "event", "type": "discord.MessageReceived" },
      "dispatch": { "type": "discord.ImportMessage", "payload": { "id": "{{payload.id}}" } }
    },
    {
      "id": "0192…",
      "on": {
        "kind": "event",
        "type": "stelis.ChatMessageSent",
        "where": { "bot": "bot-speaker" }
      },
      "dispatch": {
        "type": "stelis.SendChatMessage",
        "payload": { "bot": "bot-watcher", "content": "{{payload.content}}" }
      }
    },
    {
      "id": "0192…",
      "on": { "kind": "event", "type": "RecipeAdded", "where": { "title": ["Soup", "Stew"] } },
      "dispatch": { "type": "AddRecipe", "payload": { "title": "Warm: {{payload.title}}" } }
    }
  ],
  "version": 3
}
```

`id` is a server-minted UUIDv7. It names the trigger in the log, in warnings and in the
origin of what it dispatches. `on.kind` and `on.type` name the entry that fires the
trigger; `on.where` maps dotted payload paths to a string, number, or boolean, or to a
list of them. Every entry must hold for the trigger to fire: a scalar must equal the
payload value at that path with the same type, and a list matches when it contains the
value. A path that resolves to nothing never matches. `where` is the only filter: who
fired the entry is read from the payload like any other field, which is what the `bot`
field of `stelis.ChatMessageReceived` and `stelis.ChatMessageSent` is for.

`dispatch` is the command to append. `{{type}}`, `{{origin}}`, `{{id}}`, `{{timestamp}}`
and `{{payload}}` insert the envelope's fields into every string of the payload, at any
depth, `{{payload}}` as indented JSON; a dotted path such as `{{payload.title}}` reaches
into the payload. A string that is exactly one placeholder passes the raw value through,
so `"{{payload.attachments}}"` dispatches the array rather than its JSON text; into a
field the command's schema declares as a string it renders as text instead, so
`"{{payload.count}}"` delivers the digits. When the placeholder's path resolves to
nothing the field is omitted. A placeholder embedded in longer text that resolves to
nothing stays literal. Saving a trigger checks what can be known before an entry fires:
a required field of the command the payload never sets, or a value with no placeholder
in it that the command's schema refuses, answers `400`. The rendered payload is validated
by the command's schema when it is dispatched; a refused dispatch is logged as a warning
naming the trigger and dropped.

The dispatched command's origin is `trigger:<id>`, beside `handler:<name>`,
`workflow:<name>` and `bot:<id>`, so the timeline shows which trigger fired it. Its
causation is the firing entry and its correlation is carried over. Entries whose origin
starts with `trigger:` never fire triggers, and history never fires a trigger; only live
appends do.

Triggers chain: a dispatched command's handler appends with the command as causation, a
`stelis.SendChatMessage` to a bot becomes a `stelis.ChatMessageReceived` caused by the command.
The bot replies with `stelis.SendBotReply`, caused by the received message;
its `stelis.ChatMessageSent` is caused by that reply command. A trigger that
reacts to a bot's `stelis.ChatMessageSent` and messages that same bot would make it answer
itself forever, so the dispatcher counts trigger dispatches along the causation chain: an
entry's count is its cause's count, plus one when the entry's own origin is a
`trigger:`. An entry whose count has reached 10 fires no trigger, and the skip is logged
as a warning with the entry's type, the trigger's id and the limit. The count is kept for
the most recent 10,000 live entries; an entry whose cause has aged out starts a fresh
chain. The list accepts whatever is saved; the hop limit is what stops a loop.

**`stelis.SendChatMessage`** sends a message into a bot's chat with
`{ bot, content, chatId?, attachments? }`. Without `chatId`, the handler uses the bot's
latest chat, opening one if needed. It emits `stelis.ChatMessageReceived`. Invalid
attachments produce a warning and the text is delivered without them. An unknown or
unavailable bot, or a chat belonging to another bot, rejects the command.

**`stelis.SendBotReply`** sends a reply with
`{ chatId, taskId, content, notice?: "session-finished" }`. `taskId` must identify a
running or finished session of the chat, whose bot the reply comes from. The handler
emits `stelis.ChatMessageSent`, caused by the command, attributed to `taskId` and
correlated by `chatId`. It copies `notice` onto the event. Replies carry no attachments
and do not feed the bot's incoming message queue. An unknown chat or invalid session
rejects the command with `stelis.CommandRejected`.

Both handlers return `{ chatId, messageId }`. `stelis_say` saves a `stelis.SendBotReply`
command and returns `{ status: "accepted" }` without waiting for delivery; the reply
reaches chat history a moment later. A reply the handler rejects is a
`stelis.CommandRejected` in the log and is not retried. With `wait: true`, it returns
`"received"` with the next user message or `"pending"`. Omitting content only waits.

Workflows (`context.send`), scripts (`POST /api/commands`) and MCP tools can send both
commands. Both are listed by `GET /api/registry` and may be named in `mcp.tools` and a
bot's `mcpTools`. The trigger command picker excludes `stelis.SendBotReply` because a
trigger has no session ID to supply.

**Storage.** Triggers live on the `triggers` stream as three events, one per trigger per
change: `stelis.TriggerAdded` and `stelis.TriggerChanged` carry `{ id, on, dispatch }`,
`stelis.TriggerRemoved` carries `{ id }`. A save is one append of the batch these make up,
with the expected version, so a save that adds one trigger, edits two and removes one is
atomic and bumps the stream version by four. The list is a fold from id to trigger in
insertion order: `Added` inserts, `Changed` replaces in place, `Removed` deletes.

**API.** `GET /api/triggers` answers `{ triggers, version }`; `version` is `0` before the
first save. `PUT /api/triggers` takes `{ triggers, version }`, the full list as the
client wants it, and answers the same shape. The server diffs the list against what is
saved: a trigger without an `id` is added and minted one, a saved id missing from the
list is removed, an id whose `on` or `dispatch` differ is changed, and an unchanged one
appends nothing. A list equal to what is saved appends nothing and answers the current
version. Order in the response follows the saved list, with additions at the end. `PUT`
answers `409 triggers_conflict` when the stream version is not `version`, and
`400 invalid_triggers` for a malformed trigger, an unknown event or command type, an `id`
that is not in the saved list, or a `stelis.SendChatMessage` whose `payload.bot` is not a
known bot. A trigger whose `payload.bot` is currently unavailable stays in the list and is
skipped when it matches, with a warning naming it.

**Templates.** `triggerTemplates`, declared by the project or a plugin, are presets the
chat offers under **Add trigger** → **From templates**. Each has a unique `name`, a
`title` for the menu, an optional `description` shown as the item's tooltip, and a full
`trigger`. Empty strings in `where` and in `dispatch.payload` are blanks the user fills
in before saving; a template's blank `bot` is pre-filled with the bot the list was opened
for:

```ts
triggerTemplates: [
  {
    name: "discord.channelMessage",
    title: "Discord message in a channel",
    description: "Choose a server and channel the Discord bot can access, and the bot.",
    trigger: {
      on: {
        kind: "event",
        type: "discord.MessageReceived",
        where: { channelId: "", authorIsBot: false },
      },
      dispatch: {
        type: "stelis.SendChatMessage",
        payload: { bot: "", content: "{{payload.content}}", attachments: "{{payload.attachments}}" },
      },
    },
  },
],
```

Loading fails when two templates share a name, a template names a type that is not a
declared event or command of its kind, or `dispatch` names an undeclared command.
`GET /api/registry` returns the templates as `triggerTemplates`.

**The Triggers page.** The chat's navigation has a **Triggers** page beside **Chat** and
**Settings** when `dynamicBots` is set. It lists every saved trigger, in list order, as
one sentence each: _On **RecipeAdded** event, where **title** is `Soup`, dispatch command
**AddRecipe** with **title** is `Warm: {{payload.title}}`_, or _On
**stelis.ChatMessageSent** event, where **bot** is @speaker, send a message to @watcher
with **content** is `{{payload.content}}`_. A `bot` field, in a filter or a command
payload, is a field whose choices are the saved bots, rendered as a mention: the bot's
avatar and name in the accent color. A trigger naming a bot the page does not list
renders by its id and is sent back unchanged. The menu beside a sentence offers **Edit**
and **Delete**. Editing turns the sentence's values into controls in place, and each
change applies at once; the check mark that replaces the menu returns to the plain
sentence, and is unavailable while the trigger is incomplete, which also keeps a new or
incomplete trigger editable.

**Add trigger**, below the list, needs no bot. Its **Add manually** starts an editable
sentence at _On **type** event_, with an × beside the check mark that discards it until
the check mark is first used, and the rest is built in place from the _+_ chip at the
end of the sentence. Its dropdown lists what is still missing: _where…_, then _and…_,
adds a filter whose field is picked from the type's schema, or typed as a path when the
type declares none; _then send a message to_ and _then dispatch command_ add the action,
after which nothing else is offered. The × after a filter or the action removes it. A
sentence without an action does not save.

The type is a searchable dropdown of the choices from `GET /api/registry` as an events
group and a commands group, project types before `stelis.*` ones. Choosing _then send a
message to_ dispatches `stelis.SendChatMessage` to the first saved bot, fills `content`
with `{{type}}` and one `{{payload.field}}` line per top-level field of the type's schema,
and, on a `stelis.ChatMessageSent` trigger, pre-fills `where: { bot: … }` with a bot other
than the recipient when one exists; that filter can be edited or removed like any other.
The generated content is replaced when the type changes; an edited one stays. Choosing
_then dispatch command_ offers a dropdown of the registry's other commands and one value
per top-level field of the chosen command's schema, each accepting placeholders. Required
fields must be filled in, blank optional fields are omitted from the payload, and a
command whose schema lists no fields is dispatched with an empty payload. Each filter's
field is a dropdown of the schema's remaining fields, and its value takes a control typed
for the field: a dropdown for enums, booleans and bots, a number input for numbers, text
otherwise. A trigger with an empty filter does not save.

The page edits the list locally. **Save changes** sends one `PUT /api/triggers` with the
full list, carrying the version the edits started from, so a conflicting save elsewhere
answers `409` and the edits stay on screen with the server's reason. A new trigger has
no `id` until the response supplies one. **Discard changes** returns to the saved list,
which also follows the three trigger events live.

The **Triggers** panel of a bot's editor is the same list narrowed to the triggers that
mention the bot: a `where.bot` equal to the bot, or a `stelis.SendChatMessage` whose
`payload.bot` is the bot. It has its own **Save changes** and **Discard changes**; saving
is one `PUT /api/triggers` with the full list, the bot's entries replaced in place and the
others untouched, carrying the version from the panel's first edit. _Then send a message
to_ and templates address the edited bot. The editor's own save writes the bot alone and
never touches triggers. A new bot has no panel until it is saved; the tab says so.

Plugins can supply read-only choices for trigger filter and command fields. Add
`fieldOptions: { [source]: async ({ fold }) => [{ value, label }, ...] }` to the plugin and
annotate the field's Zod schema with
`.meta({ "x-stelis-options": { plugin: "name", source: "channels", label: "Channel" } })`.
The chat renders such fields as a searchable picker backed by
`GET /api/plugins/:name/options/:source`; text that matches no choice is kept as typed, so
raw IDs and placeholders work in the same box. Providers run on the server, read settings
through `fold`, and must return public choices only.

String prompts can insert resolved top-level state fields with `{{fieldName}}`, such as
`{{recentMessages}}` or `{{pendingMessages}}`. Objects use JSON; the built-in message
arrays use their compact JSON representation. Unknown placeholders remain literal text.
An empty prompt is allowed. Stelis still appends its chat instructions.

The prompt label offers the available state variables on hover. Info boxes at the bottom
of the CLI commands panel show the CLI command for a new session, plus the command for a
reused session while sessions are reused, each captioned beneath its box. A command is
cut to one line and expands on click. Commands refresh after edits and reference
`{{newSessionPrompt}}` and `{{reopenedSessionPrompt}}` instead of repeating the full prompts.
These display placeholders include Stelis chat instructions when a real session starts.
`POST /api/bots/preview` accepts the same body as creation and returns
`{ newSession, reopenSession, stateVariables, stateValues, cwd? }`; `reopenSession` is `null` when reopening
is disabled. Preview resolves state using example messages and placeholder IDs, lists the
state keys available across both session modes, and calls the real command builders with
symbolic prompts. `stateValues` includes resolved display values and descriptions of
session message sources. When a field exists in both modes, its displayed value comes
from the fresh-session preview. Keep state loaders read-only: previews evaluate them
before a bot exists. Preview never spawns a process or appends an event. Session-time state
and IDs replace the examples when a real session starts.

#### Bot sessions

**State resolves before the prompt and CLI.** `state(session)` returns an object or a
promise of one. Each top-level field can be a value, a promise, or a zero-argument function
that returns either. Stelis runs those functions, awaits the fields together, and passes
one resolved state object to the selected prompt callback and CLI callback. TypeScript
infers each resolved field's type. State is recomputed for every session, including reopens.
Use `readLastEvent(Event, { url: session.stelisUrl })` in a state loader for saved settings.
If preparation fails, the run fails without spawning a process, and queued messages can
start another session.

`newSessionPrompt` and `reopenedSessionPrompt` are optional strings or synchronous functions
of the resolved state. Stelis selects `newSessionPrompt` for a fresh conversation and
`reopenedSessionPrompt` when reopening. If `reopenedSessionPrompt` is omitted, it uses
`newSessionPrompt`. An empty string suppresses the custom prompt for that session.
Stelis appends its chat instructions and exposes the result as `session.prompt` to the
CLI callback. MCP discovery supplies tool names, descriptions and input schemas.

The templates pass the session context through `.mcp.json`:

```json
"headers": {
  "X-Stelis-Task-Id": "${STELIS_TASK_ID:-}",
  "X-Stelis-Chat-Id": "${STELIS_CHAT_ID:-}"
}
```

Claude expands these environment variables in HTTP headers. See the
[Claude MCP configuration docs](https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcpjson).

**The session is a shell command.** `newSession` is a string or a synchronous
`(session, state) => string` callback. Optional `reopenSession: { withinMs, command }`
uses the same command shape. It runs when the current conversation has a successful
session and the incoming message arrives less than `withinMs` milliseconds after the
preceding chat message, whether from the user or bot. At the limit or beyond, Stelis
uses `newSession`. Omitting `reopenSession` or setting `withinMs: 0` always starts fresh.
`withinMs` must be finite and non-negative. Queued messages use the first pending
message's arrival time, so waiting for a process or state loader does not change the choice.
Model, allowed tools and other CLI options belong in the command string. Load async data in `state`.
Optional `reopenTerminal` takes the same shape and is resolved with the session's command.
The chat's "Reopen session" runs it in the finished session's terminal, with `STELIS_TASK_ID`
and `STELIS_CHAT_ID` blanked: a process for a human to inspect the conversation, which
answers nothing in the chat. Stelis records the string with the run, so it still works
after pruning or a server restart. For Claude,
`` ({ taskId, sessions }) => `claude --resume ${sessions[0] ?? taskId}` `` resumes the
conversation the session belonged to.

The session context carries `chatId`, `taskId`, `botName`, the host's `stelisUrl`, and the
newest user `message` assigned to this session. `sessions` holds
successful run ids from the conversation being reopened, oldest first, so `sessions[0]`
is its resume target. A new conversation receives an empty `sessions` list, including
after the reopen window expires. Later reopens target that new conversation, even after
a server restart. Failed launches are skipped. `history()` resolves the full live chat.
`getMessages({ withinMs: 10 * 60_000 })` returns earlier messages from a snapshot taken when preparation
starts, followed by all of this session's pending messages regardless of age. It includes
the time boundary and excludes messages queued for later sessions. `withinMs` is a
non-negative duration in milliseconds, measured backward from session start.
Use `getPendingMessages()` to select only pending requests. An idle chat starts with one
user message, while the next session receives all messages left in the queue.
`getPendingMessages()` returns that entire batch, oldest first, regardless of age. It
excludes earlier history and messages queued for later sessions. Use it in reopened
prompts to avoid repeating context already present in the resumed conversation.
Both queries return arrays synchronously. Call `.toString()` on the result to format it as
compact JSON containing each message's `messageId`, `from`, and `content`. An empty result
formats as `[]`. The state callback receives this context before `session.prompt` exists.

**A session ends when its turn ends.** The example runs `claude` interactively, so
the terminal on the dashboard accepts keystrokes and the process would otherwise stay up
after its reply. `stelis end-session` on the CLI, or `POST /api/chats/:id/done` with
`{ taskId }`, tells the host the turn is over: it ends the process and the run succeeds
with `{ exitCode, done: true }`, so the chat shows idle. The HTTP response is sent before
terminating the session's process. Five seconds later, if the chat holds no bot message
from that session, the service appends a `stelis.SendBotReply` with content
`Session finished` and `notice: "session-finished"`. The wait gives a reply the session
sent just before ending time to land, since `say` returns before its handler delivers it.
The handler accepts a finished session, so the notice lands after the process has exited. The widget shows a
completion bubble, and outgoing-message triggers deliver it to destinations such as
Discord. Any message from that session suppresses the notice, including a progress
update. `done` for a session that has already ended returns `{ done: false }` and posts
nothing. Failed and stopped sessions do not produce a completion notice.
`stelis_say` carries no `done`, so the model's chat tool cannot end a session early.
The templates register a Claude Code `Stop` hook in `.claude/bot-hooks.json` that runs
`stelis end-session`, passed with `--settings` so it applies only to hosted sessions. Claude
Code fires `Stop` whenever the main agent finishes a response and waits for input, and
not on an interrupt, a permission prompt, or a subagent finishing. An agent without such a
hook exits when it is done, which succeeds the run on exit code 0, or uses a wrapper that
sends the signal when the process goes quiet. A session that expects a quick follow-up may
call `stelis_say` with `wait: true` instead; each call waits up to 25 seconds, and a pending
result means no message arrived.

**Three session shapes, chosen by the config.** A bot with `reopenSession` uses its
command for follow-ups within the configured window, so `claude --resume` continues
the conversation at `sessions[0]`. A bot that defines only `newSession` gets a fresh
process per message and reads history through `history()` or `stelis_chat_history`. A
session that waits with `wait: true` takes the next message itself without exiting.

**One session at a time per chat.** A message that arrives while a session is waiting for
one, through `wait: true`, is handed to it. Otherwise it queues in memory, in log order, and
`GET /api/chats/:id` lists it under `queuedMessageIds` so the chat UI can show it as queued.
When the session ends, by its own `done`, a stop, or exiting, the next session starts through
`reopen`, or `command` without one, with every queued message as `messages`. So a reply to a
bot's question needs no listening loop on the bot's side: the bot ends its turn after asking,
and the reply starts the next one. `POST /api/chats/:id/stop` is the interrupt: it kills the
running session, fails its run with `{ stopped: true }`, and the queued messages start the
next session at once. The chat UI offers it beside the first queued message. Nothing waits in
memory across a restart: a message received with no host to run it stays in the log as
received.

**Bot tools can be commands or workflows with command triggers.** List command definitions
in `mcpTools`, for example `mcpTools: [ReadCookbook, AddRecipe, changeTemplate]`. Use commands
with `defineHandler` for reads and saves. Use workflows for work that runs steps and needs
an instance to watch. Register each command in `commands` with exactly one handler or
workflow, and each workflow tool in `workflows`. Expose the tools through the main server
in `config.ts`:

```ts
mcp: {
  tools: [ReadCookbook, AddRecipe, changeTemplate],
},
```

The main `/mcp` endpoint advertises these as individually named tools with their command
input schemas. Call `ReadCookbook({})` or `AddRecipe({ recipe: ... })` directly; there is no
`tool` or `input` wrapper. `mcpTools` selects which of those definitions a bot may use.
Every bot tool must also appear in `mcp.tools`. Project tool names must be unique and
cannot start with `stelis_`, which is reserved for built-ins.

The templates' `.mcp.json` carries `X-Stelis-Task-Id` and `X-Stelis-Chat-Id` from the hosted
session's environment. These headers bind each call to its chat and run without adding
routing fields to command payloads. A bot connection discovers only its allowed project
tools; each call checks the session and records the same origin, correlation and causation
as a CLI tool call. Clients without chat headers can call the project's exposed tools
without a bot session; those commands use origin `mcp`.

The server validates input against the command schema. A command tool returns
`{ commandId, status, caused, result?, reason? }` directly. `done` confirms completion;
`rejected` means the handler threw before appending, and `failed` means it threw after
appending. The optional `result` is the handler's JSON object return value, also available
through `send(command, { await: true })`. Handler results are retained in memory, not
recorded as workflow outcomes. After 25 seconds an unsettled command returns `pending`.
Check saved state before retrying a change.

A workflow tool returns `{ commandId, workflowId }`. Read its outcome through a project
status tool or the dashboard. Scripts can use `GET /api/workflows/:id/wait`, which returns
the workflow status and the handler's result under `result`. A tool the bot does not list,
or invalid input, returns an error for the session to correct.

**Every bot session is a run.** The reserved type `stelis.bot.session`, claimed under
`bot:<id>`, with the chat id as correlation and the triggering message as causation. It appears
on the dashboard with its terminal and recorded log like a workflow step, spawned in a PTY with
`STELIS_URL`, `STELIS_TASK_ID`, `STELIS_CHAT_ID` and `STELIS_CORRELATION_ID` in its environment
and the `stelis` CLI on its PATH, which is what lets a hook inside the agent call `stelis end-session`.
Its exit code is its outcome: 0 succeeds, anything else fails; a session ended by its own
`done` succeeds with `{ done: true }` whatever its exit code, and a stop fails it with
`{ stopped: true }`. A session running at shutdown is abandoned like a workflow step, and its
message is not re-run. Like the other PTY hosts, `bots` needs the optional `node-pty`.

**The server mints chat ids.** `POST /api/bots/:bot/chats` returns one; a client keeps it to
continue the chat.

The rendered prompt tells the agent to use MCP: who it is, which ids to pass, one whole
message per `stelis_say`, and `stelis_chat_history` to read the chat. The tool descriptions
carry the rest: `wait: true` waits for the next message. Ending the session is the hook's job.
`stelis_chat_history` returns 10 messages by default, newest first. Pass `before` with a
message ID to read older messages, or `after` for newer messages. Both boundaries are
exclusive. `limit` accepts 1-100 and `order` accepts `desc` or `asc`. Page backward by
passing the returned `nextCursor` as `before`, or forward with `order: "asc"` and
`nextCursor` as `after`. Keep the other boundary when reading an interval. No `nextCursor`
means the interval is exhausted.
`stelis_run_tool` returns command outcomes directly and workflow IDs for workflow tools.
Workflow outcomes are available through project status tools and the dashboard. The port is
unauthenticated, so the tool list guides the model but does not enforce access control.

The `minimal` and `cookbook` templates use `Chat` from `stelisjs/react`. Chat includes
its styles and renders in a shadow root, including dialogs, menus, and tooltips,
so host styles cannot reach its controls. No CSS import is needed. Pass the bot name, projected `chatId` and
`entries`, and `catchingUp` and `thinking` flags. The component renders the
floating launcher and opens a large modal with a searchable bot list on the left and
the selected chat beside it. Before a bot is selected, the chat area shows a prompt.
Drag the divider to resize the bot list, or focus it and use the arrow keys. Home and
End set its minimum and maximum width. Select a bot to read
or send messages; the bot list stays visible when switching chats. Escape or the
close button dismisses the modal and returns focus to the launcher. Each row shows the
latest message or thinking status and its unread count; opening the list does not
mark replies as read. Messages go through the provider's server. A message sent while
the bot works is shown as queued, with an interrupt action on the first one that stops the
running session so the queued messages start the next.
The `queued` and `interrupt` labels are overridable like the rest.
For multiple bots, pass `bots={[{ bot, chatId, entries, catchingUp, thinking }, ...]}`
instead of the single bot props. Each bot keeps its own draft and chat id while
navigating. Bot names must be unique within the list.
Templates keep their own event reducers and conversation selection rules.
Sessions appear in the conversation. While the bot works, a terminal icon beside the
thinking dots opens the running session's terminal in a second modal with expandable
command details; it is enabled once `/api/runs` lists the run. An entry with a `taskId`,
the session that sent it, gets a session options menu on hover. "Attach to session"
opens the terminal while the run is live and is disabled once it has exited. A finished
session offers "Reopen session" instead, shown only when its dispatch recorded a
`reopenTerminal` command. It calls `POST /api/runs/:taskId/reopen` and opens the terminal.
With `dynamicBots`, replies carry their session's `taskId`; a template's own reducer sets
it from the `stelis.ChatMessageSent` envelope. On small screens, bots appear across the
top of the chat.
`terminalTaskId` can supply the running task before the chat status reports it;
`onWatch` adds a shortcut to an app's own terminal viewer.
`openChat` can override how a bot's conversation is opened on its first message.
Controlled `open` and `draft`
props, with `onOpenChange` and `onDraftChange`, let app actions prepare a message.
For a single bot, an app action that opens with a nonempty controlled draft goes
directly to its conversation. The launcher always opens the bot list.

### `prompt`

What a claimed task tells its worker is part of the task's contract, alongside its input
schema and its outcome events, so a `task()` normally writes one:

```ts
const appendNote = task({
  input: z.object({ n: z.number() }),
  onSuccess: NoteAppended,
  onFail: NoteFailed,
  prompt: ({ taskId, input }) => `Append one line to NOTES.md describing tick ${input.n}.

Use the MCP tools with taskId ${taskId}. Inspect the run with stelis_get_task.
When the line is written, call stelis_success with data {"line": "…"}.
If the work cannot be done, call stelis_fail with data {"reason": "…"}.`,
});
```

It is handed to the worker verbatim. stelis adds nothing to it, supplies none of it, and
has no wording of its own to fall back on. If the agent should know how to report the
outcome, it has to be written here. `input` arrives
parsed against the task's own schema, so its fields are typed.

The server runs it, being the one participant that always has the definitions, and the
claim response carries the result, so `stelis claim`, a workflow step's `command` and the
dashboard all show the same text. Nothing in the lifecycle makes an agent follow it. The
task only requires an outcome, so a human who claims one can say whatever they like to
their own session.

`prompt` is optional, and nothing stands in for one a task does not write. Not every
task is worked by an agent that has to be told what to do in prose: for one whose type and
input already say it, a prompt would be a restatement, and a workflow step's `command` that
carries its own instructions needs none either. Leave it out and the absence travels:

- a claim carries no `prompt` field, and `stelis claim` prints the task's input instead,
  the dispatch verbatim rather than a prompt dressed up as one;
- `GET /api/tasks/:id/prompt` answers `{ "prompt": null }`, which the dashboard's prompt
  panel shows as "no prompt, this task type defines none".

## The `minimal` template

What `stelis create` scaffolds, and the one worked example of every piece above fitting
together: a scheduled workflow for a clock, a command handler behind the UI's one button, two
other workflows, a bot with one of them as its tool, a React UI folding the log with a chat
widget for that bot, and tests over both folds. Nothing external beyond Postgres.

Its own `README.md` is the walkthrough. It covers the loop end to end, then reads through
the files one by one explaining why each piece is written the way it is. It ships in the
project, beside the code it describes, so it stays true to the version you scaffolded from.

## Emitting from a script

Anything outside the server reaches the log through client functions. That covers a workflow
step's script, a git hook, a one-off:

```ts
import { emit, readLastEvent } from "stelisjs";
import { Tick } from "../events/events.ts";

const tick = await readLastEvent(Tick); // payload is typed { n: number }
await emit(Tick.create({ n: (tick?.payload.n ?? 0) + 1 }));
```

None of them requires a url. All resolve one the way the CLI does: `STELIS_URL` first, which is
injected into every workflow step, then the project's own `port`, then the
default. Pass
`{ url }` to override it. An emit carries `origin: "script:<filename>"` unless `{ origin }`
says otherwise, so the log records which script wrote an event, and `create` validates the
payload before it leaves the script. A server that refuses one rejects with an `StelisError`
carrying its `code` and, for a payload the registry rejects, the zod issues in `details`; a
server that is not up rejects saying which url it tried.

`emitAll` appends several events as one fact. A script syncing an issue tracker meeting an
issue for the first time has one: the issue, and the comments it already carries.

```ts
await emitAll([IssueCreated.create(snapshot), CommentsAdded.create({ key, comments })]);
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

A script Stelis spawns in a workflow step has a run, and
what it appends is the account of what that run did. It says nothing to become part of it:
the host puts the lineage in the environment, `emit` and `emitAll` read it there beside
`STELIS_URL`, and the events land carrying the run's task id and the correlation id its
dispatch opened.
The runs tab counts them on the run's row and opens the event log on them; the event's own
lineage panel lists the dispatch, the claim and the outcome beside it. A workflow dispatches
its steps under its own correlation id, so a run it started has its script's events in the
workflow's correlation too.

```ts
await emit(IssueCreated.create(snapshot)); // the run's
await emit(IssueCreated.create(snapshot), { run: { taskId, correlationId } }); // another's
await emit(HeartbeatSent.create({}), { run: null }); // no run
```

A batch belongs to one run the way it carries one `origin`: two runs in the same `emitAll`
is a 400 that appends none of them. A script run by hand has no variables to read, so its
events receive a fresh correlation id and no task id.

`readLastEvent(Event, { url })` returns the last event of that type by log position,
or `undefined` if none exists. It fetches a single row from the database, excludes commands,
and types the payload when given an event definition. A bare type name returns an
`unknown` payload. The URL override is optional.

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
restart, a crash mid-loop or a manually started workflow re-derives exactly what was already
emitted and re-emits none of it. Reporting each issue as one atomic append is what keeps
that true partway through: the issue and its comments land together or not at all, so a
fold never meets comments for an issue it has not seen, and a loop that dies at the fifth
of twenty leaves four whole issues on the log and nothing half-told.

Use a [scheduled workflow](#scheduled-workflows) to run this script with `execute`.
Each step has an outcome, a terminal, and a row on the runs tab.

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
  return task.claimedBy?.startsWith("step:") ? (
    <SessionTerminal taskId={task.taskId} />
  ) : (
    <Prompt task={task} />
  );
}
```

There is no second component: a run this process no longer hosts has no PTY to attach to,
so a UI shows its [task log](#task-logs) as text instead.

It takes three props. `running: false` leaves the scrollback readable and refuses
keystrokes, which is what an exited run gets. `visible: false` hides the terminal
without unmounting it, so scrollback survives a tab switch. And `testId`. It connects to
the server the surrounding `StelisProvider` names rather than to the origin the page came
from, because a UI is served on a port of its own, and it loads `@xterm/xterm` and its
stylesheet with the first terminal mounted, so a UI that renders none never pays for them.

The element it renders is a `div.terminal`, or `div.terminal.dead` when not running, and
nothing more. Give it a height in your own CSS: the terminal fits itself to the box it is
in, and a box with no height fits to nothing.

Which tasks have a run to show is already in the folded task state: `claimedBy` reads
`step:<taskId>`. Whether that run is still alive is `GET /api/runs`; a
task whose claim names a run the snapshot no longer lists has a log rather than a terminal.
There is no discovery API beyond those. The `minimal` template's `notes` UI is this in
full: it polls the runs, puts a terminal button on every note whose task has one, and opens
it in a `<dialog>`. The dashboard adds the fallback: the live terminal while the run is up,
`GET /api/tasks/:id/logs` through `plainText` once it is gone.

For a client that is not React, the protocol on `WS /api/runs/:taskId/terminal` is:

- on connect the server sends the terminal's bounded scrollback as text frames, then live
  output as the PTY produces it;
- the client may send `{"type": "input", "data": "y\r"}` and
  `{"type": "resize", "cols": 120, "rows": 40}`. Anything else is dropped, and the socket
  outlives the run's process, so what an exited run wrote stays readable on it.

These endpoints have no auth, and what makes that tolerable is that the upgrade is refused
unless the request's `Origin` is loopback: a real PTY over HTTP is arbitrary command
execution as whoever ran `stelis start`. A UI written against this qualifies because Vite
serves it on `localhost`, not because it is trusted. Reaching a terminal from another
machine is an authentication design, not a matter of loosening the check.

## CLI reference

The CLI is for scripts and human operators. Agent sessions use the
[MCP tools](#mcp-agent-tools).

```
stelis create <name> [--template minimal|cookbook]       scaffold (default: minimal)
stelis start                                             run the composed server

# operators (HTTP to config.port)
stelis claim [task-id] [--type t] [--<field> value ...] [--no-git-context]
stelis tasks [--type t] [--<field> value ...]
stelis task <task-id>
stelis events [--type t ...] [--<field> value ...] [--from p] [--last n] [--json]
stelis logs <task-id> [--plain]
stelis chat <bot> [--chat <id>] [--stop]
stelis chats [--bot <name>]
stelis chat history <chat-id>

# completion for scripts and humans
stelis success --task <id> [--data '{...}']
stelis fail    --task <id> [--data '{...}']

# scripted bot sessions (chat and task default to STELIS_CHAT_ID / STELIS_TASK_ID)
stelis say [--chat <id>] [--wait] "text"
stelis end-session [--chat <id>] [--task <id>]
stelis run <tool> --input '{...}'
```

**Task selection.** With no id, `claim` takes the oldest pending task, FIFO, whose
type is not reserved. Workflow steps and bot sessions use reserved `stelis.*` types
and are claimed by their hosts. An explicit claim must name their type or ID. `--type` filters by the task's key in `config.tasks`; any other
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
claimed it, the outcome's payload, and the workflow instance that dispatched it.

**Run logs.** `stelis logs <task-id>` prints what the run working that task wrote. It reads
Postgres, so it works for a run that ended in an earlier `stelis start`. A task no run ever
wrote for is not a failure: it says so and exits 0. See [Task logs](#task-logs).

**Chats.** `stelis chat <bot>` opens a chat and reads it interactively: each stdin line is a
message, the bot's replies and each session's start and end print as they arrive, and Ctrl-C
leaves the chat open. `--chat <id>` continues one instead of opening a new one, and `--stop`
kills its running session. `stelis chats` lists open chats and their status, and
`stelis chat history <id>` prints the chat oldest first. See [Bots](#bots).

**Script completion.** `stelis success` and `stelis fail` report structured outcomes for
scripts and humans. Workflow steps without a `result` schema complete
through their exit codes and need no completion call.

**Scripted bots.** `stelis say` returns once its reply command is saved; the reply reaches
the chat a moment later, and a rejected reply is a `stelis.CommandRejected` in the log.
`--wait` keeps the script waiting for the next user message. `stelis end-session`
ends the session with its run succeeded. A text-only wait
prints the message content. A message with attachments prints the full message as JSON,
including each attachment's local `path`, so a script can read the file.
`stelis run` calls a tool and prints a command outcome as JSON or a workflow ID. Scripts can
collect a workflow outcome through `GET /api/workflows/:id/wait`, repeating on `pending`.

**Which server.** `--server`, else `STELIS_URL`, else the port the project's `config.ts`
declares.

There is no `stelis emit`. Scripts write events by importing [`emit`](#emitting-from-a-script).
The port itself is unauthenticated; see [Limitations](#limitations).

## MCP agent tools

`stelis start` serves a Streamable HTTP MCP endpoint at
`http://127.0.0.1:<port>/mcp`. Configure an MCP client with that URL and give the
agent the Run ID it should work. The host claims the Run before starting the session;
for a manually hosted session, use `stelis claim` or the dashboard first.
The endpoint implements protocol `2026-07-28` and does not support the older
initialization handshake, protocol sessions, GET event
streams, task claiming, or task dispatch.

For a Claude session, put this `.mcp.json` beside `config.ts` and pass its path to
`--mcp-config`. Stelis injects `STELIS_URL` into hosted sessions.

```json
{
  "mcpServers": {
    "stelis": {
      "type": "http",
      "url": "${STELIS_URL:-http://localhost:1234}/mcp"
    }
  }
}
```

Compatibility was exercised with Node 24 and the official TypeScript SDK client
`@modelcontextprotocol/client@2.0.0`. That client must opt into the new revision:

```ts
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const client = new Client(
  { name: "my-agent-host", version: "1.0.0" },
  { versionNegotiation: { mode: { pin: "2026-07-28" } } },
);
await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:1234/mcp")));
```

The endpoint exposes these six built-in tools, followed by the project tools from `mcp.tools`:

| Tool                  | Use                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------ |
| `stelis_get_task`     | Read the Run's prompt, input, status, and completion contracts                                               |
| `stelis_success`      | Record a successful Outcome with required `data`                                                             |
| `stelis_fail`         | Record a failed Outcome with required `data`                                                                 |
| `stelis_say`          | From a bot session: send one message into the chat; with `wait` return the next                              |
| `stelis_chat_history` | Read a bounded chat page, newest first by default; use before/after, limit and order                         |
| `stelis_run_tool`     | From a bot session: call a command and return its outcome, or start a workflow and return its id             |

`stelis_say`, `stelis_run_tool` and `stelis_chat_history` obtain session IDs from the
MCP connection headers. Hosted bots omit those arguments; current headers take precedence
over IDs retained in a resumed conversation. Clients without headers supply IDs explicitly.
Project tools use their own command inputs and obtain bot context from the same headers.
`stelis_run_tool` remains available for existing clients; new bots call the named tools
directly. Workflow tools return an ID; project status tools can expose their recorded
outcomes. See [Bots](#bots).

Call `stelis_get_task` first. Its completion contracts name the Outcome event and
return the Zod schema converted to JSON Schema in input mode. `merged_input` means
runtime validation checks `{ ...task.input, ...data }`; `data_only` means a Workflow
Step's per-Run schema checks `data` alone. A conversion with custom refinements,
coercion, catch fallbacks, preprocessing, or an unrepresentable Zod type returns
`exact: false` and lists its limitations. Runtime Zod validation remains authoritative.

Bots collect clarifications through chat before starting workers.

Mutating calls are not idempotent. If the connection drops after `stelis_success` or
`stelis_fail`, inspect the Run's terminal status before retrying. JSON-RPC request IDs
do not deduplicate domain operations.

A task definition can make this workflow explicit in its own Prompt:

```ts
prompt: ({ taskId, input }) => `Rebase ${input.owner}/${input.repo}.
Your Stelis Run ID is ${taskId}. Inspect it with stelis_get_task before reporting.
Finish with stelis_success, or use stelis_fail if the work cannot be completed.`,
```

Stelis passes that Prompt unchanged. It does not add MCP instructions to task
definitions that omit them.

Ordinary Task definitions remain available after a restart, and persisted Runs
and Outcomes can be inspected by ID. A Workflow Step's per-Run success schema exists
only while that Run is open in the step host. If its Workflow instance dies, later
inspection and completion fall back to the Workflow Step task type's loose Outcome
schema, matching the existing restart behavior.

## HTTP API

Everything the CLI and the UIs do goes through these. No auth in v0; it is a localhost
tool.

`GET /api/events` accepts `from` as an exclusive position cursor, `types` and `kinds`
as repeated or comma-separated lists, and `limit` to keep the last matching events in
position order. `correlationId`, `causationId`, `streamId` and `origin` filter Envelope
fields; repeated values use the last value. Other parameters are equality filters on
top-level payload fields. Filters compose; unknown Envelope values return an empty list.
Correlation reads use a database index. With no `limit`,
`/api/events?correlationId=<chatId>` returns the chat's complete matching history.

| Method | Path                                       | Purpose                                                                                                                                                                                                                                                             |
| ------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/health`                              | `{ ok, version }`                                                                                                                                                                                                                                                   |
| POST   | `/mcp`                                     | Streamable HTTP MCP endpoint with built-in tools and configured project tools                                                                                                                                                                                       |
| GET    | `/api/events/stream`                       | SSE firehose: history from position 0, then live; events only unless `?kinds=event&kinds=command`                                                                                                                                                                   |
| GET    | `/api/events`                              | history as one JSON body, filtered by position, type, kind, envelope or payload; see query parameters above                                                                                                                                                         |
| POST   | `/api/events`                              | emit an event, or an array of them as one atomic append; validated against the registry, `stelis.*` types refused; `taskId`/`correlationId` on the body file it under a run; refused from a browser under `emitFromUi: false`                                       |
| POST   | `/api/commands`                            | send one command; validated against the command registry, `stelis.*` refused except the built-in `stelis.SendChatMessage` and `stelis.SendBotReply`, recorded before its handler runs; `?await=1` answers with the handler's outcome, `202 pending` once `?timeoutMs=` (25s at most) runs out |
| GET    | `/api/tasks`                               | the task board, with the filters the CLI takes                                                                                                                                                                                                                      |
| GET    | `/api/tasks/:id`                           | one task's folded state: status, input, claim origin, outcome data, workflow                                                                                                                                                                                        |
| POST   | `/api/tasks/claim`                         | atomic select-and-claim (`{ taskId?, type?, filters? }`) → the task plus its rendered `prompt`                                                                                                                                                                      |
| GET    | `/api/tasks/:id/prompt`                    | the prompt a claim of this task would carry, for a reader that is not claiming it                                                                                                                                                                                   |
| GET    | `/api/tasks/:id/wait`                      | long-poll a task's outcome; `204` means "ask again"                                                                                                                                                                                                                 |
| POST   | `/api/tasks/:id/success`                   | complete through the task's `onSuccess` event                                                                                                                                                                                                                       |
| POST   | `/api/tasks/:id/fail`                      | complete through `onFail`                                                                                                                                                                                                                                           |
| GET    | `/api/workflows`                           | workflow definitions, triggers, next scheduled times, and instance progress                                                                                                                                                                                         |
| GET    | `/api/workflows/:id/wait`                  | long-poll how an instance ended, with the handler's result; `{ pending: true }` means "ask again"                                                                                                                                                                   |
| GET    | `/api/registry`                            | `{ events, commands, triggerTemplates }`: every declared type with its input JSON Schema, project definitions before `stelis.*` ones, plus trigger presets                                                                                                          |
| GET    | `/api/triggers`                            | `{ triggers, version }`: the saved triggers in list order and the `triggers` stream version                                                                                                                                                                         |
| PUT    | `/api/triggers`                            | `{ triggers, version }` → the saved list; diffs it into `stelis.TriggerAdded`/`Changed`/`Removed` as one append; `409 triggers_conflict` on a stale version, `400 invalid_triggers` otherwise                                                                       |
| GET    | `/api/bots`                                | the declared bots, each with its tools                                                                                                                                                                                                                              |
| POST   | `/api/bots/:bot/chats`                     | mint a chat for a bot → `201 { chatId }`                                                                                                                                                                                                                            |
| GET    | `/api/chats`                               | open chats and their status (`?bot=` narrows)                                                                                                                                                                                                                       |
| GET    | `/api/chats/:id`                           | one chat: bot, status, running session, queued count and message ids                                                                                                                                                                                                |
| GET    | `/api/chats/:id/messages`                  | the chat's messages (`?after=` and `?from=user\|bot` narrow)                                                                                                                                                                                                        |
| POST   | `/api/chats/:id/messages`                  | a message to the bot → `202 { messageId }`; runs or queues a session                                                                                                                                                                                                |
| GET    | `/api/chats/:id/attachments/:attachmentId` | download a file belonging to this chat, with attachment disposition and nosniff                                                                                                                                                                                     |
| GET    | `/api/chats/:id/wait`                      | long-poll the next message from a side or a status change; `?taskId=` hands the running session its next message                                                                                                                                                    |
| POST   | `/api/chats/:id/stop`                      | kill the running session; the queue is untouched                                                                                                                                                                                                                    |
| POST | `/api/chats/:id/say` | from a session (`{ taskId, content }`): save a reply command → `202 {}`; a rejected reply is a `stelis.CommandRejected` in the log |
| POST | `/api/chats/:id/done` | from a session (`{ taskId }`): post a notice if the chat holds no bot message from the session, then finish it successfully → `{ done }` |
| POST   | `/api/chats/:id/tools`                     | from a session (`{ taskId, tool, input }`): call a tool → `200 { commandId, status, caused, result?, reason? }` for commands, `202` if pending or starting a workflow, or `400` with input issues                                                                   |
| GET    | `/api/runs`                                | health of every run with a terminal: workflow steps and bot sessions (memory, not the log)                                                                                                                                                                          |
| POST   | `/api/runs/:taskId/reopen`                 | spawn a finished run's recorded `reopen` or `reopenTerminal` command in its terminal → `201`                                                                                                                                                                        |
| WS     | `/api/runs/:taskId/terminal`               | the run's terminal: scrollback, then live output; input and resize back                                                                                                                                                                                             |
| GET    | `/api/tasks/:id/logs`                      | `{ chunks }`, what the task's run wrote, recorded in Postgres and outliving the run                                                                                                                                                                                 |
| GET    | `/api/logs`                                | `{ logs }`, which tasks have a recorded log, newest first, narrowed by `?task=` substring                                                                                                                                                                           |

Completion is accepted from any non-terminal state, because claiming is bookkeeping rather
than a gate.
The outcome payload is `{ ...task.input, ...data }` validated against the outcome event's
schema; on failure the zod error comes back to the caller and the task is unchanged, so a
worker can retry with corrected data.

## Limitations

Deliberate v0 exclusions:

- **No event schema versioning.** Changing an event's shape can make old log entries
  unparseable, because they are read back exactly as they were written.
- **No auth on the HTTP API.** Anything that can reach the port can emit events and complete
  tasks. It is a localhost tool.
- **Workflow instances die on restart.** A handler's position between steps lives in memory
  and never in the log, so every in-flight instance is marked `abandoned` at boot. Tasks
  survive, being folded from the log, and a late completion still records the work.
  The outcome is flagged orphaned so a human can re-trigger.
- **No global `maxWorkers`.** A workflow's `concurrency.limit` caps its own instances, not the
  process as a whole, and a task type nothing dispatches automatically is still the
  human's to pick up.
- **No generic MCP emit.** The agent tools stay narrow: UIs and scripts
  emit over HTTP, agents complete tasks.
- **No checkpointed subscriptions, no migrations tooling, no SSR UIs.**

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

The domain language is in [UBIQUITOUS_LANGUAGE.md](stelis/UBIQUITOUS_LANGUAGE.md).

## License

MIT
