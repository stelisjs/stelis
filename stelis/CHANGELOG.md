# Changelog

## Unreleased

- The chat's **Triggers** page keeps **Discard changes** and **Save changes** in a footer
  pinned below the scrolling trigger list, laid out like the bot editor's footer. A plugin's
  settings form does the same with **Save settings** and its saved or error message.

- `stelis_say` no longer takes `done`. A hosted session ends through its end-of-turn hook
  running `stelis say --done`, or by exiting; the model cannot end it early or race the
  hook. `done` remains on the CLI and on `POST /api/chats/:id/say`.

- A session that finishes without ever having replied sends "Session finished" as a regular
  bot message, carrying `notice: "session-finished"` on `stelis.ChatMessageSent`. It lands in
  chat history and reaches outgoing-message integrations such as Discord like any other
  reply. Bot messages in chat history and the API now carry the sending session's `taskId`. The chat widget renders it as a smaller, bordered bot bubble, and hides empty bot
  bubbles that carry no attachments.

- The chat's **Settings** page has a sidebar of sections beside its content, laid out like
  the bot list beside a conversation and sharing its resizable width. **Plugins** is the
  first section; the plugin list opens in the content area, and a selected plugin's form
  replaces it under a **Plugins › name** header with a back button.
  The bot editor's header has the same back button, and its close button closes the chat.
  Chat labels gain `back`.

- Triggers are a list of their own, saved on the `triggers` stream as `stelis.TriggerAdded`,
  `stelis.TriggerChanged` and `stelis.TriggerRemoved`, read and written through
  `GET`/`PUT /api/triggers` with the stream version. A trigger is `{ id, on, dispatch }`: it
  reacts to an event or command, narrowed by `on.where`, and always ends by dispatching a
  command under the `trigger:<id>` origin with the firing entry as causation. A payload
  string that is exactly one placeholder passes the raw value through, or renders as text
  into a field the command declares as a string; saving refuses a literal value the command's
  schema rejects or a required field the payload never sets. Entries a
  trigger dispatched never fire triggers, and a causation chain holding ten trigger
  dispatches fires no more. `stelis.SendChatMessage` is a built-in command, in a
  `stelisCommands` aggregate beside `stelisEvents`, that puts `{ bot, content, attachments? }`
  on the bot's latest chat; `stelis.ChatMessageReceived` and `stelis.ChatMessageSent` carry
  `bot`, so `where: { bot }` selects one bot's chats. `triggers` is no longer part of a
  dynamic bot's settings, and `TriggerDef` is exported as `EntryDef`. `TriggerRegistry`,
  `TriggerDispatcher` and `sendChatMessageHandler` are exported for composing the runtime
  by hand.

- The chat's navigation gains a **Triggers** page when `dynamicBots` is set. It lists every
  saved trigger as one sentence, including triggers that involve no bot; a `bot` field, in a
  filter or a command payload, is a picker of the saved bots rendered as a mention.
  **Add trigger** needs no bot; _then send a message to_ addresses the first bot and, on a
  `stelis.ChatMessageSent` trigger, pre-fills a filter excluding the recipient. **Save
  changes** is one `PUT /api/triggers` carrying the version the edits started from, and a
  conflict keeps the edits on screen with the server's reason. **Discard changes** returns to
  the saved list. The **Triggers** panel of a bot's editor is the same list narrowed to the
  triggers mentioning that bot, with its own save and discard; a new bot has no panel until
  it is saved. Chat labels gain `triggerOr` and `triggersAfterSave` and lose `triggerMessage`,
  `triggerFrom`, `triggerFiredByOthers`, `triggerFiredBySelf`, `triggerAddFiredBy`,
  `removeTriggerFrom` and `triggerDispatchAs`; `triggerMessageBot` reads _send a message to_
  with the bot following it.

- Chat uses shadcn/ui controls, dialogs, menus, and tooltips while retaining its layout.
  Styles are included inside Shadow DOM, including all popup and terminal styles, with no
  Tailwind setup needed in consuming apps. Replaced custom controls and styles are removed.

- The chat widget shows sessions in the conversation instead of a sessions sidebar. A
  terminal icon beside the thinking dots opens the running session, and each bot reply
  offers "Attach to session" while its session is live and "Reopen session" once it has
  finished. `ChatEntry` gains `taskId`; the sessions panel labels, `showSessions`,
  `hideSessions` and `resizeSessions` are gone. Bots and dynamic bot templates accept
  `reopenTerminal`, recorded with each session and run by `POST /api/runs/:taskId/reopen`.

- Workflows accept multiple triggers and `concurrency: { limit, onOverlap }`, replacing
  `maxConcurrent`. Overlap policies are `queue` by default, `ignore`, and `restart`.
  Restart requires a limit of one, awaits cleanup, and keeps the latest pending trigger.
  Instances aborted by `restart` record `stelis.WorkflowCancelled` and appear in the
  dashboard; ignored and superseded command triggers are rejected.
  Discord settings changes now reconnect the listener automatically.

- Handlers and workflows can send local commands with `context.send`, optionally
  awaiting their outcomes. Discord receiving workflows use `discord.ImportMessage`
  to share duplicate checks through a command handler.

- `stelis.Started` triggers startup workflows on every boot. Shutdown now awaits
  active workflow and handler cleanup before closing the log.
  The Discord plugin uses the `discord.listenForMessages` workflow for DMs and server messages,
  records `discord.MessageReceived`, and deduplicates live delivery and history imports.

- Workflows default to `concurrency: { limit: 1, onOverlap: "queue" }`, queuing further triggers in log order.
  Set a higher limit for parallel instances or `Infinity` for unlimited concurrency.

- Dynamic bots take `triggers`: an event or command type and a message. When a matching
  entry is appended, the bot receives the message on its latest API chat as if a user had
  sent it, with `{{type}}`, `{{payload}}` and `{{payload.field}}` filled from the envelope.
  History and the bot's own appends never fire one. The bot editor has a **Triggers** panel
  fed by `GET /api/registry`, which lists every declared event and command with its input
  JSON Schema. The `botReference` chat label is gone.

- The chat's bot editor opens from a **Settings** button and splits into a side menu:
  **Bot profile** (name, avatar, new session prompt), **CLI commands** (template, settings,
  session reuse, and captioned info boxes at the bottom showing the generated commands,
  each cut to one line and expanded on click, with the reused-session command only while
  sessions are reused) and **Triggers**.
  Session reuse is a **New session per message** checkbox with the window in minutes
  when unchecked; the reopened session prompt always comes from the template. Chat labels
  gain `botProfile`, `cliCommands`, `newSessionPerMessage`, `reuseSessionHelp`, `reuseSessionMinutes` and
  `invalidReuseMinutes`; `botSettings`, `reopenedSessionPrompt`, `advancedBotOptions`,
  `reopenWithinMs`, `reopenWithinMsHelp`, `invalidWithinMs`, `commandPreviewHelp`,
  `commandPreviewLink`, `noReopenCommand` and `updatingCommands` are gone. The template is a dropdown, and
  array-of-enum settings such as **Allowed tools** are a dropdown with a checkbox per option;
  the closed dropdown lists two choices and summarises the rest with the `moreSettingOptions`
  label.

- Send the complete `stelis_say` or CLI `say --done` HTTP response, then allow 250 ms
  for the client to process it before terminating the bot session. This fixes the
  observed shutdown-triggered Claude Code retry without a reply cache or content deduplication.

- Remove Asks, their task and outcome definitions, `stelis_ask`, the Ask HTTP route,
  `stelis answer`, and the dashboard Questions tab. Remove Ask pagination, abandonment,
  answer forms, and browser task completion helpers. Bots gather clarifications in chat.

- Remove the `stelis_wait` MCP tool and its schemas, workflow adapter, and lookup retries.
  Read workflow outcomes through project status tools, the dashboard, or the existing HTTP API.

- Hosted chat tools use session IDs from MCP headers, including on reopened sessions.
  Bot prompts no longer repeat chat and run IDs or instruct the agent to pass them.

- `readLastEvent(Event, { url })` returns the last event of one type, or `undefined`.
  The database returns one row by log position using a type/position index.
  Cookbook language settings and the minimal tick script use it.

- Agent prompts and examples use MCP exclusively. The CLI remains available to scripts
  and humans, including `success` and `fail`; the standalone `ask` and `wait` commands
  are removed. Bot prompts explain
  how to continue a pending chat wait without resending the reply.

- `config.mcp.tools` extends the main MCP endpoint with directly callable Command and
  Workflow tools. Clients discover each tool's name and input schema. Bot connections
  supply chat and run IDs through HTTP headers and discover only their `mcpTools`.
  `stelis_run_tool` remains available for existing clients.
- Bot setup now uses `state`, `newSessionPrompt`, `reopenedSessionPrompt`, `newSession` and `reopenSession`.
  `reopenSession` contains `withinMs` and `command`; follow-ups below that message gap
  resume the current conversation, while messages at or beyond it start a new one.
  The bot tool list is named `mcpTools`, replacing `tools`.
  State fields resolve before prompt and CLI generation on every session. Move async reads
  out of `command`/`reopen` and into `state`; move `persona` into `newSessionPrompt`. CLI callbacks are
  synchronous and receive the resolved state as their second argument. Reopened sessions use
  `reopenedSessionPrompt`, falling back to `newSessionPrompt` when omitted.
  `session.getMessages({ withinMs: 10 * 60_000 })` reads recent history from the session-start
  snapshot and includes all pending messages regardless of age.
  `session.getPendingMessages()` selects all pending messages assigned to the session. Both return
  arrays with `.toString()` for compact JSON containing message IDs, senders and content.
- Bots as a `bots` config key. `defineBot` declares session state, a prompt, CLI commands for a
  chat session, and the workflows it may trigger as tools. A message over the HTTP API runs a session as a `stelis.bot.session` run; the
  agent session replies with `stelis_say` and starts tools with `stelis_run_tool`, and every message in
  both directions is an event, so a chat is a fold on the timeline. One session at a time per
  chat, with later messages queued in memory; `stelis chat` drives a chat from the terminal.
- Workflow instances record their end as `stelis.WorkflowSucceeded` or `stelis.WorkflowFailed`,
  carrying the handler's return value when it is a JSON object. `GET /api/workflows/:id/wait`
  reads that outcome. A shutdown-abandoned instance records
  nothing, so a restart still marks it abandoned.
- The MCP endpoint adds `stelis_say`, `stelis_chat_history` and `stelis_run_tool`.
  Hosted bot connections supply session IDs through MCP headers.
- `POST /api/chats/:id/messages` answers 503 `chat_not_ready` until the bot session host is
  listening, so a message sent while the server boots is refused rather than recorded and
  never run. A `say` or tool call from a finished session of the chat is caused by the chat's
  latest user message.
- `stelisjs/react` exports `BOT_SESSION_TASK_TYPE`, so a UI can pick a chat's sessions out
  of the task lifecycle events.
- The `minimal` template declares a `notes` bot with `summarizeNotes` as its tool, and its
  UI gains a chat widget: a bubble with an unread badge, a panel folded from the chat
  events, and the outcome of each tool the bot ran as a system line.

## 0.1.5

- Workflow step `command` and `reopen` callbacks may now return promises. The host resolves
  both callbacks before dispatching or spawning the step.
- Cancelling a run or stopping the host during callback preparation prevents the unfinished
  step from appearing on the task board.

## 0.1.4

- The server now exposes an MCP endpoint with tools for inspecting, completing, failing,
  asking about and waiting on tasks. Workflow steps receive the MCP URL, and task schemas
  describe their input and completion contracts to agents.
- The dashboard opens on a virtualized Timeline of commands, events and task runs. Its
  detail drawer follows causation links, shows structured data and pages recorded output
  without moving existing rows when new activity arrives.
- `GET /api/logs/entries` and `TaskLogStore.entries` page timestamped output across runs by
  bigint cursor and optional task IDs. Reopen commands are recorded with workflow steps, so
  finished sessions can reopen after pruning or a server restart.
- The minimal template pins Claude to Sonnet for new and resumed sessions. Generated
  `NOTES.md` output is excluded from source control and published package tarballs.

## 0.1.3

- `pnpm pack` and `pnpm publish` build first, and the build removes output left over from
  sources that no longer exist; a template's installed `node_modules` stays out of the
  tarball.

## 0.1.2

- `defineHandler`'s `trigger` also takes an event: any number of handlers may react to the
  same event, where a command still takes exactly one. A throw from an event-triggered
  handler records nothing, since there is no sender to answer.
- `maxConcurrent` on `defineWorkflow`: caps how many instances of a workflow run at once.
  Further triggers queue in memory, in log order, and show as `queued`; a restart drops
  the queue the way it abandons a running instance.
- `defineHandler({ trigger, handler })`, declared under `handlers` in config: a command's
  handler as one function, with no name, no steps and no instance on the dashboard. A throw
  before its first append records `stelis.CommandRejected`, as a workflow's does.
- `fold(reducer, initial, { types?, kinds? })` on the handler and workflow contexts: folds
  the server's own log, so a handler decides on the state a UI's `useProjection` shows.
- `send(cmd, { await: true })` on both clients, `POST /api/commands?await=1`: resolves once
  the handler has returned or refused with `{ command, status, caused, reason? }`, `202
pending` only when `timeoutMs` runs out.
- `emitFromUi: false` in config: `POST /api/events` refuses a browser, naming `send`.
- The `minimal` template's UI sends `RequestTick`, handled in `handlers/tickOnRequest.ts`;
  `useStelis()` returns `send` first. The README's contract is fold the log, send commands.
- **Breaking:** `definePipeline`, `PipelineRouter` and the `xstate` dependency are gone.
  A pipeline was the heavyweight answer to a command; a workflow or a handler is now the
  only reaction model. `config.ts` refuses a `pipelines` key by name. Every envelope,
  dispatch-metadata and CLI field named `pipelineId` is now `workflowId`. The dashboard
  loses its pipelines tab and a run row its pipeline column.
- **Breaking:** `sessionConfig` and `SessionHost` are gone, along with `stelis.TaskReleased`
  and the `released` task status they produced. Give a task session's work to a workflow
  step's `execute` instead, with `config.tasks` still dispatched from a handler or workflow.
  `GET /api/sessions` and `POST /api/sessions/:taskId/reopen` are now `GET /api/runs` and
  `POST /api/runs/:taskId/reopen`, listing every run with a terminal; the terminal WebSocket
  moves to `/api/runs/:taskId/terminal`. `config.ts` refuses a `sessionConfig` key by name.
- [ADR 0009](./docs/adr/0009-handlers-and-workflows-are-the-reaction-model.md) records the
  decision above; ADR 0002 and the auto-spawn half of ADR 0003 are marked superseded.
  `plan.md` and `workflow.md`, describing an earlier feeders-and-pipelines design and the
  removed `dev-workflow` template, are deleted.

## 0.1.1

- Commands: `command(name, schema)` beside `event()`, declared under `commands` in
  config, stored in the log with events under `kind: "command"` and handled by exactly one
  pipeline or workflow (`trigger` accepts either). Reads default to events; `kinds` on
  `EventLog.read`, `GET /api/events`, the SSE stream, `readEvents`, `StelisProvider` and
  `useProjection` opts in. `POST /api/commands` and `send` on both clients issue one; a
  handler failing before it appends anything records `stelis.CommandRejected`.
- `reopen` in a workflow `execute` spec: a shell string or function of `{ taskId }` that
  brings the finished step back at a prompt in its own terminal and cwd, like a
  `sessionConfig` entry's `reopen` does for a task session. Offered per run on the
  dashboard (`reopenable` on the step's `GET /api/sessions` entry) and started through
  the same `POST /api/sessions/:taskId/reopen`; held only while the host keeps the
  finished run.

- `crons` in config: scripts run on a five-field cron schedule, each execution a run on
  the board, dispatched, claimed under `cron:<taskId>` and completed from the exit code,
  with the script's terminal and recorded log on the dashboard like a task session's.
- A schedules tab on the dashboard: each cron entry with its next fire and run count,
  from `GET /api/crons`. A task row on the tasks tab opens into the type's details: its
  latest run, and for a scheduled type the schedule and a "run now" button backed by
  `POST /api/crons/:type/run`.
- A PTY now reports a signal death as `128 + signal` instead of node-pty's `0`, so a
  killed session or cron script never reads as a clean exit.
- `emit`, `emitAll` and `readEvents` from `stelisjs`: what a script outside the server
  writes and reads the log with. They resolve the server themselves (`STELIS_URL`, else the
  project's `port`), stamp `origin: "script:<filename>"`, and type payloads from the event
  definitions they are given, so the `minimal` template's `tick` script holds neither a
  url nor a cast. `emitAll` appends several events as one atomic fact, which `POST
/api/events` accepts as an array.

## 0.1.0

First release. Events, tasks, pipelines and projections over a Postgres
event log; the `stelis` CLI; the React client and dashboard; the `minimal` and
`dev-workflow` templates. See [README](../README.md#limitations) for what v0
deliberately leaves out.
