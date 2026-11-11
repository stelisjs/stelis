# Architecture

Stelis is built as ports and adapters. The domain and its use cases live in `core/` and know nothing about Postgres, terminals, the file system or HTTP. Each of those lives in its own adapter under `adapters/`, and `main/` is the one place that plugs them together.

## One request, end to end

A page calling its store's `AddTodo({ text: "Buy milk" })` travels like this:

```
react/store.ts                       finds no UI handler for the command
  → react/client.ts                  send(): POST /api/commands
  → adapters/http/routes/commands.ts parses the body into an external entry
  → core/events/external-append.ts   externalCommand: checks the type, payload, origin and secrets
  → core/events/event-log.ts         EventLog.append
  → core/events/ports.ts             EventLogStore.append (the port)
  → adapters/postgres/event-store.ts INSERT … (the adapter)
```

The reply is a receipt: the appended command and whether a handler or workflow takes it. The store keeps the command's id and reads how the command ends from the event stream it already follows. `core/runs/workflow-router.ts` records that end: `stelis.CommandHandled` or `stelis.CommandFailed` for a handler, `stelis.WorkflowSucceeded`, `WorkflowFailed` or `WorkflowCancelled` for a workflow, and `stelis.CommandRejected` for either when it throws before it appends. `stelis.CommandHandled` and `stelis.WorkflowSucceeded` carry what the handler or workflow returned. `core/system/command-end.ts` reads an entry as the end of the command it names.

A refusal travels back the same way. `externalCommand` throws `AppendRefused("unknown_command_type")`, a plain domain error. `adapters/http/errors.ts` maps it to a 400, and the store turns the message into its failed event.

A caller outside a store, such as a script, can post to `/api/commands?await=1` instead, and `core/events/send-command.ts` holds the request with `sendAndAwait` until the command ends or the 25 s wait runs out. A bot's tool call over MCP reaches the same `sendAndAwait` through `sendTool`.

A read takes a shorter road. A UI handler's `query(ReadNotes.create({ … }))` is `GET /api/queries/ReadNotes?input=…`, which `adapters/http/routes/queries.ts` hands to `core/events/queries.ts`. `Queries.query` parses the input and calls the query's handler with `getState` and `signal`. Nothing is appended, so the answer goes back in the response body and nowhere else.

## Layout

```
stelis/src/
├── shared/       tiny helpers every layer may use
├── core/         domain + use cases + ports; no Node, no infrastructure
│   ├── events/
│   ├── runs/
│   ├── bots/
│   ├── triggers/
│   ├── plugins/
│   ├── config/
│   └── system/
├── adapters/     one directory per piece of infrastructure
│   ├── postgres/
│   ├── pty/
│   ├── fs/
│   ├── http/
│   └── mcp/
├── main/         builds the object graph and starts the server
├── cli/          the `stelis` binary
├── client/       Node SDK over HTTP
├── react/        React components over HTTP
├── testing/      fakes published as `stelisjs/testing`
├── index.ts      `stelisjs`
└── events.ts     `stelisjs/events`
```

### Dependency rules

```
            ┌──────── main ────────┐
            ▼                      ▼
        adapters/*  ──────────►  core  ──►  shared
                                   ▲
cli ──► main                       │
cli, client, react ─── HTTP ───────┘ (types only)
testing ──► core
```

- `core/` imports only `zod`, `uuidv7`, `shared/` and itself.
- `shared/` imports no packages and no other layer.
- An adapter imports `core/` and `shared/`, never another adapter and never `main/`.
- `client/` and `react/` reach the server over HTTP. They may import types from `core/` but not adapters or `main/`.
- `cli/` may use `main/` to run `stelis start`, but not adapters directly.

Two checks enforce this, and both run in `pnpm lint`:

- `eslint.config.js` has one `no-restricted-imports` block per layer.
- `tsconfig.core.json` compiles `core/` and `shared/` without Node types, so `process`, `Buffer` or `NodeJS.*` there fails to compile.

## `shared/`

| File             | What it holds                                                                |
| ---------------- | ---------------------------------------------------------------------------- |
| `reason.ts`      | `reason(err)`: a readable message from any thrown value                      |
| `sse.ts`         | `SSE_CAUGHT_UP`, the marker that splits history from live events in a stream |
| `plain-text.ts`  | `plainText(output)`: strips terminal escape sequences from PTY output        |
| `served-ui.ts`   | `servedUi()`: the server URL the UI host hands a page it serves              |
| `page-bridge.ts` | `pageBridge()`: the stores a page exposes, for a test that drives the page   |

## `core/`

Each area has a `ports.ts` declaring the interfaces it needs from the outside world. Everything else is domain types, folds and the services that use them.

### `core/events/`: the event log

| File                 | What it holds                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event.ts`           | `defineEvent`, envelopes, the event registry                                                                                                                     |
| `command.ts`         | `command()`, `uiCommand()` and `query()`, the command and query registries                                                                                       |
| `event-log.ts`       | `EventLog`: validated appends, reads and subscriptions over an `EventLogStore`                                                                                   |
| `ports.ts`           | **`EventLogStore`** port, stored row shapes, `ConcurrencyError`, `AppendConflictError`                                                                           |
| `projection.ts`      | `projection()`, `GetState`, reducers                                                                                                                             |
| `get-state.ts`       | `createLogGetState(log)`: reduces projections over the log                                                                                                       |
| `secret.ts`          | `secret()` schema marker; locates secret fields in a payload                                                                                                     |
| `secret-ref.ts`      | Secret references in stored payloads, and the checks that refuse them from outside                                                                               |
| `external-append.ts` | **Use case.** `sendExternal`, `externalCommand`: commands that arrive from outside the process. Throws `AppendRefused(code)`                                     |
| `send-command.ts`    | **Use case.** `sendAndAwait` sends a command and waits for the workflow it starts. `sendTool` does the same for a bot's tool call. Every wait is capped at 25 s  |
| `event-query.ts`     | **Use case.** `queryEvents(log, filter)`: filtered reads by type, kind, correlation, stream, origin or payload                                                   |
| `queries.ts`         | **Use case.** `Queries.query` answers a query through its handler within the 25 s wait and never touches the log. Throws `QueryRefused(code)` or `QueryRejected` |

### `core/runs/`: runs, workflows and terminals

| File                          | What it holds                                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `run.ts`                      | `defineRunType`, run specs                                                                                                            |
| `run-fold.ts`                 | `foldRun`: run state from `RunStarted` / `RunSucceeded` / `RunFailed`                                                                 |
| `run-board.ts`                | `RunBoard`: the live run map kept up to date from the log                                                                             |
| `run-view.ts`                 | `RunView`: the shape a run is served in                                                                                               |
| `run-service.ts`              | **Use case.** `RunService`: list, read and inspect runs, wait for an outcome; `complete()` reports one                                |
| `completion-report.ts`        | Validates and records a run's reported completion                                                                                     |
| `run-log-recorder.ts`         | Buffers terminal output and flushes it to a `RunLogSink`                                                                              |
| `workflow.ts`                 | `defineWorkflow`, triggers, concurrency, lineage                                                                                      |
| `workflow-router.ts`          | `WorkflowRouter`: starts, queues and tracks workflow instances                                                                        |
| `workflow-scheduler.ts`       | Arms cron timers for cron-triggered workflows                                                                                         |
| `workflow-step-host.ts`       | `WorkflowStepHost`: runs workflow steps as processes through a `ProcessHost`                                                          |
| `cron.ts`, `cron-schedule.ts` | `cron()` triggers and the cron expression parser                                                                                      |
| `terminals.ts`                | `RunTerminal` wraps a `ProcessHandle` with scrollback replay and respawn. Also `TerminalHost`, `SessionTerminals`, `combineTerminals` |
| `schema-inspection.ts`        | JSON Schema views of zod inputs, for the UI and MCP                                                                                   |
| `errors.ts`                   | Domain errors: `UnknownRun`, `UploadRefused`, `InvalidTriggers`, `PluginNotConfigured` and the rest. No HTTP statuses                 |
| `ports.ts`                    | **`ProcessHost`** / `ProcessHandle` / `ProcessSpec` ports and the **run log** ports (`RunLogSink`, `RunLogReads`)                     |

`ProcessSpec` carries a label, a command, a `cwd` exactly as written in config, and extra variables. Resolving the path and building the environment is the adapter's job.

### `core/bots/`: bots and chat

| File                      | What it holds                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `bot.ts`                  | `defineBot`, chat messages, bot sessions, bot tools                                                                                           |
| `bot-session-host.ts`     | `BotSessionHost`: runs one session process per chat through a `ProcessHost`                                                                   |
| `chat-board.ts`           | `ChatBoard`: chat state folded from the log                                                                                                   |
| `chat-history.ts`         | Paged chat history reads                                                                                                                      |
| `chat-service.ts`         | **Use case.** `ChatService`: post messages, receive uploads, deliver replies, run bot tools                                                   |
| `send-chat-message.ts`    | The built-in handlers behind the send-message and bot-reply commands                                                                          |
| `attachment.ts`           | Attachment schema, upload limits                                                                                                              |
| `attachment-urls.ts`      | `AttachmentUrls`: the URL and on-disk path a bot sees for each attachment                                                                     |
| `dynamic-bot.ts`          | Dynamic bot templates                                                                                                                         |
| `dynamic-bot-registry.ts` | `DynamicBotRegistry`: bots created at runtime from templates, and saved settings that override config bots' defaults; `DynamicBotError(code)` |
| `dynamic-bot-preview.ts`  | Renders a template's prompts and state before the bot is created                                                                              |
| `bot-avatars.ts`          | Avatar ids                                                                                                                                    |
| `ports.ts`                | **`AttachmentStore`** port, and the `AttachmentSource` it reads from                                                                          |

An upload reaches the store as an async iterable of sources, each of which opens as an async iterable of bytes. The store writes one file at a time and never needs the whole upload in memory. An upload either arrives with a chat message (`POST /api/chats/:id/messages`) or on its own (`POST /api/attachments`), for a command to carry to a bot later through `SendChatMessage`; a file no chat message ever carried is swept when the server starts.

### `core/triggers/`

| File                    | What it holds                                                                          |
| ----------------------- | -------------------------------------------------------------------------------------- |
| `trigger-registry.ts`   | `TriggerRegistry`: user-defined triggers stored as events; the `TriggerStore` view     |
| `trigger-fold.ts`       | Trigger state from the log                                                             |
| `trigger-dispatcher.ts` | `TriggerDispatcher`: matches entries against triggers and dispatches, with a hop limit |

### `core/plugins/`

| File                 | What it holds                                                      |
| -------------------- | ------------------------------------------------------------------ |
| `plugin-settings.ts` | `PluginSettings`: per-plugin settings stored as events             |
| `plugin-options.ts`  | `PluginOptions`: option lists plugins provide for fields in the UI |

### `core/config/`

| File              | What it holds                                                             |
| ----------------- | ------------------------------------------------------------------------- |
| `config.ts`       | `defineConfig`, `StelisConfig`, `resolveConfig`, `ConfigError`            |
| `plugin.ts`       | `definePlugin`, `mergePlugins`                                            |
| `mcp-tools.ts`    | `config.mcp` tool shapes and their validation                             |
| `removed-keys.ts` | Config keys that are no longer accepted, each with a hint for what to use |

`config.ts` resolves a config object that is already loaded. Reading the file is `adapters/fs/load-config.ts`'s job.

### `core/system/`

| File               | What it holds                                                                  |
| ------------------ | ------------------------------------------------------------------------------ |
| `stelis-events.ts` | Stelis's own `stelis.*` events: run lifecycle, workflow steps, chats, triggers |
| `stelis-runs.ts`   | Stelis's own run types: workflow steps and bot sessions                        |

## `adapters/`

Each adapter implements a port from `core/`, or drives a use case from `core/`.

### `adapters/postgres/`: implements `EventLogStore` and `RunLogSink`

| File               | What it holds                                                                                |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `event-store.ts`   | `EventStore`: the event log in Postgres, with optimistic concurrency per stream              |
| `run-log-store.ts` | `RunLogStore`: terminal output per run                                                       |
| `sql.ts`           | `reachingPostgres` throws `PostgresUnreachable` when the database is down; identifier checks |

### `adapters/pty/`: implements `ProcessHost`

| File                  | What it holds                                                                                                                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pty-process-host.ts` | `PtyProcessHost`: spawns through node-pty, loaded on the first spawn. Resolves `cwd` against the project root. Kills the whole process group. Its `PtyError` names the config key that asked for a PTY |
| `spawn-env.ts`        | The environment a spawned process gets, including `stelis` on its `PATH`                                                                                                                               |
| `shell-quote.ts`      | `shellQuote` for one word and the `sh` template tag for a whole command line                                                                                                                           |

`main/` creates one host for `workflows` and one for `bots`, so a missing node-pty error points at the config key that needs it.

### `adapters/fs/`: implements `AttachmentStore`, loads config

| File                  | What it holds                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `attachment-store.ts` | `FileAttachmentStore`: uploads on disk under `.stelis/`, size limits, sweeping orphans                                    |
| `load-config.ts`      | `loadConfig(cwd)`: imports `stelis.config.ts`; `assertSingleStelisCopy` refuses a second copy of stelis in `node_modules` |

### `adapters/http/`: drives the use cases over HTTP

| File                | What it holds                                                                                                                                                                                                   |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.ts`            | `createStelisServer(deps, mounts)`: the Express app, the route table, extra mounts such as MCP, ordered shutdown                                                                                                |
| `routes/*.ts`       | One file per area: `events`, `commands`, `queries`, `runs`, `workflows`, `plugins`, `chats`, `triggers`, `logs`. Each is `(router, deps) => void`, parses the request, calls a use case and shapes the response |
| `errors.ts`         | `HttpError`; `asHttpError` maps each domain error to a status and code in one table                                                                                                                             |
| `parse.ts`          | Request body and query parsing                                                                                                                                                                                  |
| `multipart.ts`      | `readMultipart`: turns a busboy stream into a `ChatUpload` without buffering files                                                                                                                              |
| `sse.ts`            | `SseStreams`: event streams, heartbeats, closing them all on shutdown                                                                                                                                           |
| `terminal-ws.ts`    | WebSocket attach to a live run's terminal                                                                                                                                                                       |
| `loopback.ts`       | CORS for loopback origins only                                                                                                                                                                                  |
| `ui-host.ts`        | `UiHost`: serves the project's `ui` entries through Vite                                                                                                                                                        |
| `after-response.ts` | Runs work once a response has been sent                                                                                                                                                                         |

### `adapters/mcp/`: drives the use cases over MCP

| File          | What it holds                                                                                |
| ------------- | -------------------------------------------------------------------------------------------- |
| `endpoint.ts` | The streamable-HTTP MCP endpoint, exposed as a `Mount` for the HTTP app                      |
| `tools.ts`    | Tool handlers: project tools, run lookup and completion, chat. Each calls a `core/` use case |
| `schemas.ts`  | Tool input schemas                                                                           |

The MCP endpoint never imports the HTTP adapter. It only fits the `Mount` shape, and `main/` hands it to `createStelisServer`.

## `main/`

| File       | What it holds                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `start.ts` | `start(cwd)`: loads config, connects to Postgres, builds every service with its adapters, mounts MCP and returns `RunningStelis { port, uis, config, stop }` |
| `seed.ts`  | `seedProject`: appends `config.seedData` when the store is empty                                                                                             |

This is the only directory that names concrete adapters next to each other, so swapping an implementation only touches `start.ts`.

## Outside the server

| Directory  | What it holds                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli/`     | The `stelis` binary. `start.ts` calls `main/start` and turns its errors into readable `CliError`s. The commands that talk to a running server use `request()` in `shared.ts`, aimed at `--url`, then `STELIS_URL`, then the project config's port (`stelis-url.ts`) |
| `client/`  | `readLastEvent` over HTTP, for code outside the server such as a bot's `state`. Without a `url` it uses `STELIS_URL`, then the default port                                                                                                                         |
| `react/`   | `StelisProvider`, `Chat`, `SessionTerminal` and the browser client, all over HTTP and SSE                                                                                                                                                                           |
| `testing/` | Fakes for tests, published as `stelisjs/testing`                                                                                                                                                                                                                    |

### `testing/`

| File                         | What it holds                                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                   | `testLog`, `testGetState`, plus everything below                                                                                               |
| `memory-store.ts`            | `MemoryStore`: an in-memory `EventLogStore`                                                                                                    |
| `fake-process-host.ts`       | `FakeProcessHost`: records each spawn and exits as a script says; nothing is actually run                                                      |
| `memory-attachment-store.ts` | `MemoryAttachmentStore`: an in-memory `AttachmentStore`                                                                                        |
| `test-app.ts`                | `testApp`: a project's handlers, workflows and bots on the fakes above, driven by commands; `seed` starts a projection from a given state      |
| `harness.ts`                 | `setupApp` boots a `testApp` per test; `given`, `dispatch`, `expectProjection`, `expectEvent`, `expectTypes` and friends drive the current one |
| `match.ts`                   | `matches` and `assertMatches`: the partial matching the expectations use, with a diff of only what was named                                   |
| `page.ts`                    | `setupPage` serves a `testApp` and its UI and opens it in Chromium; `dispatch` then goes through the page, and `expectPage` reads its store    |

A project's tests name a setup file in vitest's `setupFiles`:

```ts
setupApp(config, { beforeEach, afterEach });
```

and then read as what they dispatch and what it leaves behind:

```ts
given(todoList, [archived]);
const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
expectTypes(AddTodo, TodoAdded);
expectProjection(todoList, [archived, { todoId, text: "Buy milk" }]);
await expectRejected(
  EditTodo,
  { todoId: archived.todoId, text: "x" },
  "An archived todo cannot be edited.",
);
```

`dispatch` waits for everything the command sets off, bot sessions included, and returns the result typed by the command's `result` schema. Given a query, it returns the answer and appends nothing. `steps` and `bots` script workflow steps and bot sessions; `app()` is the `testApp` underneath.

`setupPage(config, { beforeAll, afterAll, beforeEach, afterEach })` runs the same tests end to end: `testApp.serve()` puts the in-memory app on a loopback port, so no database is involved, `UiHost` serves the UI against it, and Playwright opens the page. Every `createStore` registers itself on `pageBridge()`, so `dispatch` finds the store that owns the command, UI commands included, and dispatches it as a click would; `expectPage` matches against the store's state, and `expectProjection` still reads the log in the test process. `given` has no place here, since the page folds the log: `emit` the events instead.

## Tests

Tests sit next to the code in each directory's `tests/` folder.

- `*.test.ts` files are unit tests. Most of `core/` is tested with `testing/` fakes and needs no database or PTY.
- `*.integration.test.ts` files boot `stelis/dist` against Postgres, so run `pnpm build` before them.
