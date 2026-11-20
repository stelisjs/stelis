# Architecture

Stelis is built as ports and adapters. The domain and its use cases live in `core/` and know nothing about Postgres, terminals, the file system or HTTP. Each of those lives in its own adapter under `adapters/`, and `main/` is the one place that plugs them together.

## One request, end to end

A page calling its store's `AddTodo({ text: "Buy milk" })` travels like this:

```
react/store.ts                       finds no UI handler for the command
  → react/client.ts                  send(): POST /api/commands
  → adapters/http/routes/commands.ts parses the body into an external entry
  → core/events/external-append.ts   externalCommand: checks the type, payload and origin
  → core/events/event-log.ts         EventLog.append
  → core/events/ports.ts             EventLogStore.append (the port)
  → adapters/postgres/event-store.ts INSERT … (the adapter)
```

The reply is a receipt: the appended command and whether a handler takes it. The store keeps the command's id and reads how the command ends from the event stream it already follows. `core/runs/reaction-router.ts` records that end for every command:

| Handler                                                                                                              | End in the log                                        |
| -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| returns                                                                                                              | `stelis.CommandHandled`, with what it returned        |
| throws before its first `emit` or `sendCommand`                                                                      | `stelis.CommandRejected`                              |
| throws later                                                                                                         | `stelis.CommandFailed`                                |
| cancelled by stelis: a restart overlap, a newer command superseding it in the queue, shutdown, a step stelis stopped | `stelis.CommandFailed` with `cancelled: true`         |
| `onOverlap: "ignore"` at capacity                                                                                    | `stelis.CommandRejected`, without running the handler |

`core/system/command-end.ts` reads an entry as the end of the command it names. Until then the `stelis.ListInFlightCommands` query lists the command under its id, `queued` or `running`, with the `runIds` of the steps its handler started.

A refusal travels back the same way. `externalCommand` throws `AppendRefused("unknown_command_type")`, a plain domain error. `adapters/http/errors.ts` maps it to a 400, and the store turns the message into its failed event.

A caller outside a store, such as a script, can post to `/api/commands?await=1` instead, and `core/events/send-command.ts` holds the request with `sendAndAwait` until the command ends or the caller hangs up. `timeoutMs` bounds the wait, after which a command still running answers `pending` with HTTP 202. A bot's tool call over MCP reaches the same `sendAndAwait` through `sendTool`, unless the bot lists the tool as `tool(Command, { await: false })`, which answers as soon as the command is in the log:

```
CreateIssue                           returns at 5 ms   → status "done" + result
ImplementIssue, issue merged          throws at 3 ms    → status "rejected" + reason
tool(StartSession, { await: false })  appended          → status "pending" + commandId
```

A caller holding `pending` follows the command's end in the log, as a store does.

A read takes a shorter road. A UI handler's `query(ReadNotes.create({ … }))` is `GET /api/queries/ReadNotes?input=…`, which `adapters/http/routes/queries.ts` hands to `core/events/queries.ts`. `Queries.query` parses the input and calls the query's handler with `getState` and `signal`. Nothing is appended, so the answer goes back in the response body and nowhere else.

### Stelis's own commands and queries

The chat widget, the CLI and scripts read and change Stelis's own state the way a project's UI does, through `POST /api/commands` and `GET /api/queries/:name`. `stelis chat helper` opens a chat like this:

```
POST /api/commands?await=1 { type: "stelis.OpenChat", payload: { bot: "helper" } }
  → stelis.OpenChat                   appended with its payload
  → core/bots/chat-handlers.ts        ChatService.open("helper", emit)
  → stelis.ChatOpened                 emitted, with the command as its causation
  → stelis.CommandHandled             { result: { chatId } }
GET /api/queries/stelis.ReadChat?input={"chatId":"…"}
  → core/bots/chat-handlers.ts        the chat's summary and messages, appending nothing
```

`core/system/stelis-events.ts` declares each one with `systemCommand` or `systemQuery`, which may use the reserved `stelis.` prefix, and lists it in `stelisCommands` or `stelisQueries`. `main/start.ts` and `testing/test-app.ts` merge both records into the project's registries and register the handlers, which live next to the use case they call:

| Handlers                            | Commands                                                                            | Queries                                                                                               |
| ----------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `core/bots/chat-handlers.ts`        | `CreateDynamicBot`, `UpdateDynamicBot`, `UpdateBotSettings`, `OpenChat`, `StopChat` | `ListBots`, `ListDynamicBotTemplates`, `PreviewDynamicBot`, `ListChats`, `ReadChat`                   |
| `core/bots/send-chat-message.ts`    | `SendChatMessage`, `SendBotReply`                                                   |                                                                                                       |
| `core/runs/run-handlers.ts`         | `ReopenRun`                                                                         | `ListRuns`, `ReadRun`, `ReadRunLogs`, `ReadLogEntries`, `ListProcessManagers`, `ListInFlightCommands` |
| `core/runs/execute-cli-command.ts`  | `ExecuteCliCommand`                                                                 |                                                                                                       |
| `core/sessions/session-launcher.ts` | `RunAgentSession`, `ReadSessionTitle`                                               |                                                                                                       |
| `core/plugins/plugin-handlers.ts`   |                                                                                     | `ListPlugins`, `ReadPluginOptions`                                                                    |
| `core/events/registry-handler.ts`   |                                                                                     | `ReadRegistry`                                                                                        |

A use case behind a command appends through the handler's `emit`, so every event it causes names the command, and a refusal it throws, such as reopening a run that has not finished, becomes the command's `stelis.CommandRejected` reason. A dynamic bot's events keep their own stream: `emit` takes the `streamId` and `expectedVersion` the registry appends at. `PreviewDynamicBot` renders the session command with the server's own URL, which `main/start.ts` hands its handler once the server listens.

The routes that remain carry what a command or a query cannot:

| Route                                                                                                                             | Why it is a route                                                              |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `/api/health`, `POST /api/commands`, `POST /api/commands/:type`, `POST /api/runs/:runId/commands/:type`, `GET /api/queries/:name` | The entry points themselves                                                    |
| `/api/events`, `/api/events/last`, `/api/events/stream`, `/api/terminals/stream`, the terminal WebSocket                          | Reads of the log itself, and streams                                           |
| `/api/runs/:id/wait`, `/api/chats/:id/wait`, `/api/process-managers/:id/wait`                                                     | Long polls                                                                     |
| `POST /api/attachments`, multipart `POST /api/chats/:id/messages`, `GET /api/chats/:id/attachments/:attachmentId`                 | Files                                                                          |
| `/api/chats/:id/say`, `/activity`, `/done`, `/tools`, `/api/runs/:id/success`, `/fail`, `/turn-start`, `/turn-end`                | Calls a bot session or Claude's hooks make for their own run, with its `runId` |
| `POST /api/plugins/:name/settings`                                                                                                | Its body holds secrets, which the log must not keep as a command payload       |
| `GET /api/session-types`, `PUT /api/session-types/:id/settings`                                                                   | Session type settings, read and saved by the chat widget                       |

## Command handlers and process managers

Two roles react to the log, and `ReactionRouter` runs both:

|                | Command handler (`defineHandler`)                                                 | Process manager (`defineProcessManager`)                                  |
| -------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Triggered by   | one command                                                                       | events and `cron()` ticks                                                 |
| Context        | `getState`, `emit`, `sendCommand`, `runs`, `log`, `signal`, `attachments`, `kill` | `getState`, `sendCommand`, `log`, `signal`, `attachments`                 |
| Concurrency    | `limit`, `onOverlap`, `key`; default one at a time per type                       | `limit`, `onOverlap`, `key`, `where` to decline a trigger, and `debounce` |
| Listed under   | its command id, by `stelis.ListInFlightCommands`                                  | a `processManagerId`, by `stelis.ListProcessManagers`                     |
| End in the log | `stelis.CommandHandled`, `CommandRejected`, `CommandFailed`                       | `stelis.ProcessManagerSucceeded`, `Failed`, `Cancelled`                   |
| Config key     | `handlers`                                                                        | `processManagers`, a record keyed by name                                 |

Every event a project defines is appended by a command handler, and every reaction to an event or a cron tick is a command a process manager sends:

```ts
export const watchTrunk = defineProcessManager({
  trigger: cron("* * * * *"),
  concurrency: { onOverlap: "ignore" },
  handler: async () => {
    await CheckTrunk.send({});
  },
});

export const checkTrunk = defineHandler({
  trigger: CheckTrunk,
  handler: async (_, { getState, emit }) => {
    const sha = await revParse("main");
    if ((await getState(repo)).trunk !== sha) await emit(TrunkMoved.create({ sha }));
  },
});
```

A handler that runs for twenty minutes is still one handler. A handler runs a process by sending `stelis.ExecuteCliCommand`, which answers with the exit code and what the process wrote once it exits, and starts Claude Code by sending `stelis.RunAgentSession`. The handlers behind those two commands are the only ones that start steps: a step is a run of type `stelis.step` tagged with the `commandId` and the `handler` (the command type) that resolves when the process exits, or, for a session, when the entry it ends on is appended. A step that ends before its process exits has the process stopped after a grace period, except one that set `keepAlive` and succeeded: its process runs on, an interactive terminal, until a handler calls `kill(runId)`. `concurrency: { key: ({ payload }) => payload.issueNum }` lets commands for different issues run at once while two for the same issue queue.

`sendCommand(command)` resolves when the other command's handler returns or throws, with no time limit. `sendCommand(command, { await: false })` resolves with the appended command instead:

```
A: RequestGuide handler   outcome = await sendCommand(SendChatMessage{ … })   ← parks
B: SendChatMessage        delivers the message, returns
A:                        resumes with outcome.status === "done"
```

A handler awaits a command when it needs the outcome to finish its own decision. Starting whatever comes next belongs to a process manager triggered by the event the handler recorded.

## Layout

```
stelis/src/
├── shared/       tiny helpers every layer may use
├── core/         domain + use cases + ports; no Node, no infrastructure
│   ├── events/
│   ├── runs/
│   ├── bots/
│   ├── plugins/
│   ├── sessions/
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

| File             | What it holds                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `reason.ts`      | `reason(err)`: a readable message from any thrown value                                                                               |
| `sse.ts`         | `SSE_CAUGHT_UP`, the marker that splits history from live events in a stream, and `SSE_SNAPSHOT`, the frame a UI's stream starts with |
| `plain-text.ts`  | `plainText(output)`: strips terminal escape sequences from PTY output                                                                 |
| `served-ui.ts`   | `servedUi()`: the server URL, status bar style and snapshot name the UI host hands a page it serves                                   |
| `page-bridge.ts` | `pageBridge()`: the stores a page exposes, for a test that drives the page                                                            |
| `shell-quote.ts` | `shellQuote` for one word and the `sh` template tag for a whole command line                                                          |

## `core/`

Each area has a `ports.ts` declaring the interfaces it needs from the outside world. Everything else is domain types, folds and the services that use them.

### `core/events/`: the event log

| File                  | What it holds                                                                                                                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event.ts`            | `defineEvent`, envelopes, the event registry                                                                                                                                                                                      |
| `command.ts`          | `command()`, `uiCommand()` and `query()`, `systemCommand()` and `systemQuery()` for Stelis's own, the command and query registries                                                                                                |
| `event-log.ts`        | `EventLog`: validated appends, reads and subscriptions over an `EventLogStore`                                                                                                                                                    |
| `ports.ts`            | **`EventLogStore`** port, stored row shapes, `ConcurrencyError`, `AppendConflictError`                                                                                                                                            |
| `projection.ts`       | `projection()`, `GetState`, reducers                                                                                                                                                                                              |
| `get-state.ts`        | `createLogGetState(log, cached)`: reduces projections over the log. Keeps the state of each projection in `cached` in memory at a log position, so a read folds only the events after it                                          |
| `snapshots.ts`        | `buildSnapshots(log, uis)`: folds the `snapshots` of every `ui` entry in one pass over the log, as JSON per entrypoint at one log position                                                                                        |
| `external-append.ts`  | **Use case.** `sendExternal`, `externalCommand`: commands that arrive from outside the process. Throws `AppendRefused(code)`                                                                                                      |
| `send-command.ts`     | **Use case.** `sendAndAwait` sends a command and waits for its handler to end or the caller to stop waiting. `sendTool` does the same for a bot's tool call, or answers with the command id for a tool listed with `await: false` |
| `event-query.ts`      | **Use case.** `queryEvents(log, filter)`: filtered reads by type, kind, correlation, stream, origin or payload                                                                                                                    |
| `queries.ts`          | **Use case.** `Queries.query` answers a query through its handler and never touches the log. Throws `QueryRefused(code)` or `QueryRejected`                                                                                       |
| `registry-handler.ts` | The handler behind `stelis.ReadRegistry`: every event, command and query with its input as JSON Schema, Stelis's own last                                                                                                         |

### `core/runs/`: runs, reactions and terminals

| File                          | What it holds                                                                                                                                    |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `run.ts`                      | `defineRunType`, run specs                                                                                                                       |
| `run-fold.ts`                 | `foldRun`: run state from `RunStarted` / `RunSucceeded` / `RunFailed`                                                                            |
| `run-board.ts`                | `RunBoard`: the live run map kept up to date from the log                                                                                        |
| `run-view.ts`                 | `RunView`: the shape a run is served in                                                                                                          |
| `run-list.ts`                 | `foldRuns` and `runProjection`, the chat's Runs list, the runs `stelis.RunAgentSession` and `stelis.ExecuteCliCommand` started, latest first     |
| `run-session.ts`              | `sessionFromRun`: the `ChatSession` a chat shows for a bot session or step run                                                                   |
| `execute-cli-command.ts`      | The built-in handler behind `stelis.ExecuteCliCommand`: runs its command line as a step                                                          |
| `run-service.ts`              | **Use case.** `RunService`: list, read and inspect runs, wait for an outcome; `complete()` reports one                                           |
| `run-handlers.ts`             | The handlers behind `stelis.ReopenRun` and the run, run log, process manager and in-flight command queries                                       |
| `completion-report.ts`        | Validates and records a run's reported completion                                                                                                |
| `run-log-recorder.ts`         | Buffers terminal output and flushes it to a `RunLogSink`                                                                                         |
| `reaction.ts`                 | `defineHandler`, `defineProcessManager`, their contexts, `defineRunHandler` and `Execute` for the handlers that start runs, concurrency, lineage |
| `reaction-router.ts`          | `ReactionRouter`: runs each command through its handler and each trigger through its process managers; queues, cancels, tracks them              |
| `cron-scheduler.ts`           | `CronScheduler`: arms cron timers for cron-triggered process managers                                                                            |
| `step-host.ts`                | `StepHost`: runs a handler's steps as processes through a `ProcessHost`                                                                          |
| `cron.ts`, `cron-schedule.ts` | `cron()` triggers and the cron expression parser                                                                                                 |
| `terminals.ts`                | `RunTerminal` wraps a `ProcessHandle` with scrollback replay and respawn. Also `TerminalHost`, `SessionTerminals`, `combineTerminals`            |
| `schema-inspection.ts`        | JSON Schema views of zod inputs, for the UI and MCP                                                                                              |
| `errors.ts`                   | Domain errors: `UnknownRun`, `UploadRefused`, `PluginNotConfigured` and the rest. No HTTP statuses                                               |
| `ports.ts`                    | **`ProcessHost`** / `ProcessHandle` / `ProcessSpec` ports and the **run log** ports (`RunLogSink`, `RunLogReads`)                                |

`ProcessSpec` carries a label, a command, a `cwd` exactly as written in config, and extra variables. Resolving the path and building the environment is the adapter's job.

### `core/bots/`: bots and chat

| File                      | What it holds                                                                                                                                 |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `bot.ts`                  | `defineBot`, chat messages, bot sessions, bot tools                                                                                           |
| `bot-session-host.ts`     | `BotSessionHost`: runs one session process per chat through a `ProcessHost`                                                                   |
| `chat-board.ts`           | `ChatBoard`: chat state folded from the log                                                                                                   |
| `chat-history.ts`         | Paged chat history reads                                                                                                                      |
| `chat-projection.ts`      | `chatProjection`, what `<Chat>` folds: entries, bots, running sessions, dynamic bot instances. `chatSnapshots` for a UI's `snapshots`         |
| `chat-service.ts`         | **Use case.** `ChatService`: post messages, receive uploads, deliver replies, run bot tools                                                   |
| `send-chat-message.ts`    | The built-in handlers behind the send-message and bot-reply commands                                                                          |
| `chat-handlers.ts`        | The handlers behind the bot, dynamic bot and chat commands and queries                                                                        |
| `attachment.ts`           | Attachment schema, upload limits                                                                                                              |
| `attachment-urls.ts`      | `AttachmentUrls`: the URL and on-disk path a bot sees for each attachment                                                                     |
| `dynamic-bot.ts`          | Dynamic bot templates                                                                                                                         |
| `dynamic-bot-registry.ts` | `DynamicBotRegistry`: bots created at runtime from templates, and saved settings that override config bots' defaults; `DynamicBotError(code)` |
| `dynamic-bot-input.ts`    | The input schemas for creating and updating a dynamic bot and for saving a bot's settings                                                     |
| `dynamic-bot-preview.ts`  | Renders a template's prompts and state before the bot is created                                                                              |
| `bot-avatars.ts`          | Avatar ids                                                                                                                                    |
| `ports.ts`                | **`AttachmentStore`** port, and the `AttachmentSource` it reads from                                                                          |

An upload reaches the store as an async iterable of sources, each of which opens as an async iterable of bytes. The store writes one file at a time and never needs the whole upload in memory. An upload either arrives with a chat message (a multipart `POST /api/chats/:id/messages`) or on its own (`POST /api/attachments`), for a command to carry to a bot later through `SendChatMessage`; a file no chat message ever carried is swept when the server starts.

### `core/sessions/`: Claude Code sessions by type

| File                       | What it holds                                                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `session-type.ts`          | `defineSessionType`, the model, effort and permission mode schemas, `SessionEnd`, and the `session` tag a session's Step records                                                                               |
| `session-type-registry.ts` | `SessionTypeRegistry`: each type's settings, the config's defaults overridden by `stelis.SessionTypeSettingsUpdated`; `SessionTypeError(code)`                                                                 |
| `session-launcher.ts`      | **Use case.** `SessionLauncher`: the built-in handler behind `stelis.RunAgentSession` builds the `claude` command with the MCP config and the hooks, kills a resumed session's previous run, and records turns |

A session is a kept-alive Step that ends on `stelis.SessionTurnEnded`, or on the entry `endOn` names. Claude's `UserPromptSubmit` and `Stop` hooks post to `/api/runs/:id/turn-start` and `/api/runs/:id/turn-end`, which append `stelis.SessionTurnStarted` and `stelis.SessionTurnEnded` with the last message.

While a session's process runs, the launcher appends `stelis.ReadSessionTitle` after 10 s, 10 s, 20 s, 30 s, 50 s and so on, at every turn end, and once when the process exits. Its handler reads the title Claude Code keeps in the session's transcript, through the `SessionTitles` port, and appends `stelis.SessionTitled` when the title differs from the one last read for that run.

### `core/plugins/`

| File                 | What it holds                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `plugin-settings.ts` | `PluginSettings`: per-plugin settings stored as events                                                                             |
| `plugin-options.ts`  | `PluginOptions`: option lists plugins provide for fields in the UI, plus Stelis's own `bots` source under the plugin name `stelis` |
| `plugin-handlers.ts` | The handlers behind `stelis.ListPlugins` and `stelis.ReadPluginOptions`                                                            |

### `core/config/`

| File              | What it holds                                                  |
| ----------------- | -------------------------------------------------------------- |
| `config.ts`       | `defineConfig`, `StelisConfig`, `resolveConfig`, `ConfigError` |
| `plugin.ts`       | `definePlugin`, `mergePlugins`                                 |
| `mcp-tools.ts`    | `config.mcp` tool shapes and their validation                  |
| `removed-keys.ts` | Config keys stelis refuses, each with a hint for what to use   |

`config.ts` resolves a config object that is already loaded. Reading the file is `adapters/fs/load-config.ts`'s job.

### `core/system/`

| File               | What it holds                                                                                                                      |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `stelis-events.ts` | Stelis's own `stelis.*` events, commands and queries: run lifecycle, steps, command ends, process manager ends, crons, chats, bots |
| `stelis-runs.ts`   | Stelis's own run types, `stelis.step` and `stelis.bot.session`, with their tags and success and failure data                       |
| `command-end.ts`   | `commandEnd(entry)`: reads `stelis.CommandHandled`, `CommandRejected` or `CommandFailed` as the end of a command                   |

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

`main/` creates one host for `handlers` and one for `bots`, so a missing node-pty error points at the config key that needs it.

### `adapters/fs/`: implements `AttachmentStore` and `SessionTitles`, loads config

| File                    | What it holds                                                                                                                                                                |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attachment-store.ts`   | `FileAttachmentStore`: uploads on disk under `.stelis/`, size limits, sweeping orphans                                                                                       |
| `claude-transcripts.ts` | `ClaudeTranscripts`: a session's title from `<CLAUDE_CONFIG_DIR or ~/.claude>/projects/*/<session id>.jsonl`, the last `/rename` title or else the last one Claude generated |
| `load-config.ts`        | `loadConfig(cwd)`: imports `stelis.config.ts`; `assertSingleStelisCopy` refuses a second copy of stelis in `node_modules`                                                    |

### `adapters/http/`: drives the use cases over HTTP

| File                | What it holds                                                                                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.ts`            | `createStelisServer(deps, mounts)`: the Express app, the route table, extra mounts such as MCP, ordered shutdown                                                                                                                                                                     |
| `routes/*.ts`       | One file per area: `events`, `commands`, `queries`, `runs`, `process-managers`, `plugins`, `chats`, `sessions`. Each is `(router, deps) => void`, parses the request, calls a use case and shapes the response. They carry the routes listed under Stelis's own commands and queries |
| `errors.ts`         | `HttpError`; `asHttpError` maps each domain error to a status and code in one table                                                                                                                                                                                                  |
| `parse.ts`          | Request body and query parsing                                                                                                                                                                                                                                                       |
| `multipart.ts`      | `readMultipart`: turns a busboy stream into a `ChatUpload` without buffering files                                                                                                                                                                                                   |
| `sse.ts`            | `SseStreams`: event streams, heartbeats, closing them all on shutdown                                                                                                                                                                                                                |
| `terminal-ws.ts`    | WebSocket attach to a live run's terminal                                                                                                                                                                                                                                            |
| `loopback.ts`       | CORS for loopback origins only                                                                                                                                                                                                                                                       |
| `ui-host.ts`        | `UiHost`: serves the project's `ui` entries through Vite                                                                                                                                                                                                                             |
| `after-response.ts` | Runs work once a response has been sent                                                                                                                                                                                                                                              |

### `adapters/mcp/`: drives the use cases over MCP

| File          | What it holds                                                                                |
| ------------- | -------------------------------------------------------------------------------------------- |
| `endpoint.ts` | The streamable-HTTP MCP endpoint, exposed as a `Mount` for the HTTP app                      |
| `tools.ts`    | Tool handlers: project tools, run lookup and completion, chat. Each calls a `core/` use case |
| `schemas.ts`  | Tool input schemas                                                                           |

The MCP endpoint never imports the HTTP adapter. It only fits the `Mount` shape, and `main/` hands it to `createStelisServer`.

## `main/`

| File       | What it holds                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `start.ts` | `start(cwd)`: loads config, connects to Postgres, builds every service with its adapters, mounts MCP and returns `RunningStelis { port, uis, config, stop }`. One `getState` serves handlers, queries and plugin options; it folds each of `cacheProjections` before reactions start. The `snapshots` of every `ui` entry are folded in one pass before the HTTP server starts, so they share one log position |
| `seed.ts`  | `seedProject`: appends `config.seedData` when the store is empty                                                                                                                                                                                                                                                                                                                                               |

This is the only directory that names concrete adapters next to each other, so swapping an implementation only touches `start.ts`.

## Outside the server

| Directory  | What it holds                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cli/`     | The `stelis` binary. `start.ts` calls `main/start` and turns its errors into readable `CliError`s. The commands that talk to a running server use `request()`, `send()` and `query()` in `shared.ts`, aimed at `--url`, then `STELIS_URL`, then the project config's port (`stelis-url.ts`) |
| `client/`  | `readLastEvent` over HTTP, for code outside the server such as a bot's `state`. Without a `url` it uses `STELIS_URL`, then the default port                                                                                                                                                 |
| `react/`   | `StelisProvider`, `Chat`, `SessionTerminal` and the browser client, all over HTTP and SSE                                                                                                                                                                                                   |
| `testing/` | Fakes for tests, published as `stelisjs/testing`                                                                                                                                                                                                                                            |

### `testing/`

| File                         | What it holds                                                                                                                                                                                              |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `index.ts`                   | `testLog`, `testGetState`, plus everything below                                                                                                                                                           |
| `memory-store.ts`            | `MemoryStore`: an in-memory `EventLogStore`                                                                                                                                                                |
| `fake-process-host.ts`       | `FakeProcessHost`: records each spawn and exits as a script says; nothing is actually run                                                                                                                  |
| `memory-attachment-store.ts` | `MemoryAttachmentStore`: an in-memory `AttachmentStore`                                                                                                                                                    |
| `test-app.ts`                | `testApp`: a project's handlers, process managers and bots on the fakes above, driven by commands; `seed` starts a projection from a given state                                                           |
| `harness.ts`                 | `setupApp` boots a `testApp` per test, with a UI store when given one; `given`, `dispatch`, `expectProjection`, `expectUiState`, `expectTypes` and friends drive the current one; `play` runs a `Scenario` |
| `match.ts`                   | `matches` and `assertMatches`: the partial matching the expectations use, with a diff of only what was named                                                                                               |
| `page.ts`                    | `setupPage` serves a `testApp` and its UI and opens it in Chromium; `dispatch` and `play` then go through the page's store, and `play` can screenshot each command                                         |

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

`dispatch` waits for everything the command sets off, bot sessions included, and returns the result typed by the command's `result` schema. Given a query, it returns the answer and appends nothing. `steps` and `bots` script handler steps and bot sessions, and `endTurn(runId, message)` ends a session's turn as Claude's Stop hook would; `app()` is the `testApp` underneath.

`setupPage(config, { beforeAll, afterAll, beforeEach, afterEach })` runs the same tests end to end: `testApp.serve()` puts the in-memory app on a loopback port, so no database is involved, `UiHost` serves the UI against it, and Playwright opens the page. Every `createStore` registers itself on `pageBridge()`, so `dispatch` finds the store that owns the command, UI commands included, and dispatches it as a click would; `expectUiState` matches against the store's state, and `expectProjection` still reads the log in the test process. `given` has no place here, since the page folds the log: `emit` the events instead.

`setupApp(config, hooks, { store })` runs a UI store in the test process instead: `createStore` returns `open(client)`, which runs the store's UI handlers and reducer with no React, and the harness hands it a client that appends to the test app's log and delivers each entry as it is appended. `dispatch` then takes UI commands too, and `expectUiState` reads the store, in milliseconds and with no browser. What only a page has, components, their effects and local state, the DOM, is left to `setupPage`.

A `Scenario` is a test written as data, one per file as its default export, and `play(scenario)` runs it through whichever store is open, so the same file runs in the test process and in Chromium:

```ts
export default {
  description: "rejects editing an archived todo",
  given: [TodoAdded.create({ todoId, text: "Buy bread" }), TodoArchived.create({ todoId })],
  when: [EditTodo.create({ todoId, text: "Buy oat milk" })],
  rejected: "An archived todo cannot be edited.",
  expectUiState: { error: "An archived todo cannot be edited." },
} satisfies Scenario<State>;
```

| Key                | Meaning                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| `description`      | The name of the test                                                                                 |
| `given`            | Events appended before the first command                                                             |
| `when`             | Commands the store dispatches in order, server and UI commands alike; each must be done or in flight |
| `rejected`         | The reason the last `when` command is rejected with                                                  |
| `expectProjection` | `[projection, expected]`, matched against the projection folded over the log                         |
| `expectUiState`    | Matched against the store's state, typed by `Scenario<State>`                                        |

Under `setupPage` with `STELIS_RECORD` set, `play` screenshots the page after each `when` command into `.stelis/recordings/<scenario file name>/`, as `01-CompleteTodo.png`, `02-ArchiveTodo.png` and on, so screenshot `i + 1` shows what `when[i]` produced. Each test empties its directory first. A check between two commands, of the DOM or of the appended events, or a test that clicks or fakes a bot, needs a flat `dispatch` test.

## Tests

Tests sit next to the code in each directory's `tests/` folder.

- `*.test.ts` files are unit tests. Most of `core/` is tested with `testing/` fakes and needs no database or PTY.
- `*.integration.test.ts` files boot `stelis/dist` against Postgres, so run `pnpm build` before them.
