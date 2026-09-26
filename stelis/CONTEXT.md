# Stelis

A general-purpose event-sourcing orchestration framework. Every participant folds the
log into state and sends commands; a handler folds the same log, decides and emits the
events that record what happened. A participant that is itself the source of a fact emits
it. The named roles, handler and workflow and task and UI, are variations on that one
contract.

## Language

### Core

**Event**:
A fact that happened, recorded in the Log. Users define its name and payload; the
framework owns its Envelope.
_Avoid_: message, notification

**Command**:
A request for exactly one handler to act, defined like an Event by a name and a payload
and recorded in the Log beside Events under `kind: "command"`. Where an Event fans out to
any number of readers, a Command has one Handler or Workflow, checked when the
config loads, and reaches no Projection unless one asks for Commands. A handler that fails
before appending anything answers it with `stelis.CommandRejected`. `send` resolves with
the Command as appended, or with `await` with what its handler did.
_Avoid_: request, message, action, event (when a Command is meant), dispatch (which calls
a Task)

**Envelope**:
The framework-owned metadata every Event and Command carries: kind, identity, lineage
(causation, correlation), routing (workflow, task), and origin.
_Avoid_: headers, metadata (unqualified)

**Log**:
The single, globally ordered, append-only history of all Events and Commands. It is a
record to replay, never a delivery mechanism.
_Avoid_: journal, queue, stream

**Bus**:
The live, in-memory fan-out of newly appended Events to running Participants. Delivery,
not history.
_Avoid_: broker, event bus (when the Log is meant)

**Participant**:
Anything that folds the Log into state and writes back, a Command it sends or an Event it
is the source of: handlers, workflows, agent sessions, UIs.
_Avoid_: worker, consumer, subscriber

**Projection**:
State derived by folding Events through a pure reducer. Rebuilt from the Log at any
time; owns no facts of its own.
_Avoid_: view model, cache

**Catch-up**:
The stretch during which a Participant is still folding replayed history rather than live
Events. The Log marks its end, so a Projection can say it is up to date instead of
guessing.
_Avoid_: loading, syncing

**System event**:
An Event emitted by the framework itself, under the reserved `stelis.*` namespace,
recording lifecycle facts such as task transitions.
_Avoid_: internal event, meta event

### Lineage

**Causation**:
The link from an Event to the one message that directly caused it. Walking causation
backwards reconstructs exactly why something happened.

**Correlation**:
The grouping of all Events descending from one initial Event, regardless of how many
workflows or tasks the chain crosses.

**Story**:
The informal name for everything sharing one Correlation, the complete biography of one
journey through the system.

### Tasks

**Task**:
An external work item: a contract that some outside process fulfills, made of an input
schema, Outcome events, and a Prompt where prose is needed. Never code stelis executes itself.
_Avoid_: job, handler

**Run**:
One dispatched execution of a Task: queued while pending, running from its Claim, closed by
its Outcome. What the task board folds per task id, and what the dashboard counts per Task.
_Avoid_: execution, instance, task (unqualified)

**Preset**:
A specialization of a Task by partial application, overriding its prompt, context, or
Outcome events.
_Avoid_: variant, subtask

**Claim**:
Atomically taking responsibility for a pending Task. Bookkeeping, not a gate: completion
is accepted from any non-terminal state.

**Prompt**:
What a claimed Task tells its worker, written by the Task itself and carried in the Claim.
stelis contributes no wording to it. Optional, and absent it stays absent: a Task whose type
and input are the whole brief has no Prompt, and nothing stands in for one, so an Agent session
is then the wrong way to work it. Not binding either: the Task requires an Outcome, never a
particular way of asking for it.
_Avoid_: instructions, template

**System task**:
A Task the framework defines and registers itself, under the reserved `stelis.*`
namespace, and that a user never declares in config. The Workflow Step and the Bot
session are the two system tasks.
_Avoid_: internal task, meta task

**Outcome**:
The terminal completion of a Task, success or failure, announced by emitting the Task's
mapped Outcome event.

**Outcome event**:
The user-defined Event a Task emits on completion, declared per Task and overridable per
Preset.

**Agent session**:
An external LLM session working a Run and reporting through the hosted MCP
tools. Its host supplies the Run ID. It outlives stelis restarts when a human hosts it;
one inside a Workflow Step does not.
_Avoid_: bot, worker

**MCP adapter**:
The stateless Streamable HTTP boundary at `/mcp`. It validates protocol requests and
maps built-in tools to TaskService and ChatService operations. `config.mcp.tools` adds named
Command and Workflow tools with their input schemas. A hosted Bot connection supplies Chat
and Run IDs through HTTP headers, so project tool arguments contain only Command inputs.
Built-in chat tools also use these headers instead of requiring IDs in the Prompt or tool
arguments. Current headers take precedence over IDs retained by a reopened session.
It owns no Task or Outcome. It reads Run context from each request.
_Avoid_: agent runtime, scheduler

**Orphaned outcome**:
An Outcome whose Workflow instance no longer exists, having died in a restart.
The work is kept; a human re-triggers.

### Orchestration

**Workflow**:
An imperative async handler that reacts to a Trigger by running Steps in sequence.
Defined once, instantiated per Trigger.
_Avoid_: script, saga

**Workflow instance**:
One running occurrence of a Workflow, addressed by a workflow id that travels in the
Envelope's `workflowId` field under a `workflow:<name>` origin. Memory-only: a restart
abandons it and a human re-triggers. Each Workflow defaults to
`concurrency: { limit: 1, onOverlap: "queue" }`; further Triggers queue in memory and
show as `queued`. A higher limit allows parallel instances; `Infinity` removes the
limit. At capacity, `onOverlap: "ignore"` drops new Triggers without creating instances.
`onOverlap: "restart"` requires a limit of one, aborts the current instance, awaits
its cleanup, then starts the latest pending Trigger. An aborted instance records
`stelis.WorkflowCancelled`; a Trigger that never ran leaves no durable record.

**Step**:
One `execute` call in a Workflow handler: a Run of the reserved `stelis.workflow.step`
System task, worked by the process it spawns. Its Outcome is the exit code, or the
process's explicit completion report where a `result` schema says so.
_Avoid_: stage, action

**Handler**:
The light form of a Trigger's handler: one async function given `fold`, `emit` and `tasks`,
with no name, no Steps and no instance. Runs under the origin `handler:<trigger>` and is
listed nowhere. Where a Workflow answers a Command (or an Event) with Steps, a Handler
answers it with one decision. A Command has exactly one Handler or Workflow; an Event may
have any number of Handlers, each running independently, since a throw before its first
append has no sender to answer.
_Avoid_: workflow, action, listener

**Fold**:
Reading the Log through a reducer from inside the process: the same reducer a UI's
Projection folds with, so a Handler decides on the state the UI shows.

**Trigger**:
The Event or Command type whose arrival spawns a new Workflow instance, or runs a Handler.
A Workflow accepts one Trigger or an array, including Cron triggers whose timers Stelis owns.
All of its Triggers share one concurrency policy.
An Event may trigger any number of Workflows and Handlers; a Command exactly one of
either, never both.

### Periphery

**Plugin**:
A named Stelis config composed into a host's `plugins` array. It contributes Events,
Commands and Participants to the host's Log and runtime. Every Event and Command it
declares uses its `pluginName.Type` namespace. The host owns the database and server
settings. Definitions retain their identity when merged; conflicting registrations
are refused. A Plugin may depend on other Plugins through its own `plugins` array.

**Startup**:
Stelis appends `stelis.Started` on every boot after Participants are ready. A
long-running listener is a Workflow triggered by that Event. It can also use a settings
Event and the restart overlap policy to reconnect when settings change. Historical startup
Events do not trigger work. Shutdown aborts active Workflows and Handlers and awaits
their cleanup before closing the Log; handlers must respond to their abort signal.

**Seed data**:
An optional `seedData` list in config, inserted only when the Log is empty. Entries are
Events with an optional Stream ID. Startup validates and appends the list in one
transaction before Participants start. A failure rolls back the whole list. A nonempty
Log skips it, preserving user edits. Initial Events are replayed without triggering work.

**Cron trigger**:
A Workflow's `trigger: cron(expression)`, supplied by Stelis. Each matching local minute
records `stelis.CronTriggered` for that Workflow and starts or queues an instance under
its `concurrency.limit`. The handler receives the tick's Workflow name, expression,
and scheduled timestamp. Historical ticks and missed minutes during downtime do not
start instances. Shutdown cancels the timers.

**Bot**:
A config-declared chat participant (`bots`) with a fixed `id` and an editable display
`name`: session state, a Prompt, shell commands that start
and reopen its sessions, the Commands and Workflows it may use as Tools.
Stelis resolves state before generating the Prompt and the session's CLI command, then hosts
the process. The core knows nothing about what runs inside, the way it knows nothing about
a Step's command.
`newSession` starts a fresh conversation. Optional `reopenSession: { withinMs, command }`
continues the current successful conversation when an incoming message arrives less than
`withinMs` milliseconds after the preceding Chat message. Otherwise it starts fresh.
The session context's `sessions` lists successful Runs in the conversation being reopened;
it is empty for a fresh conversation, and its first id is the resume target.
Optional `reopenTerminal` is the command a human runs to reopen a finished session's
terminal from the Chat; that process works nothing and reports nothing.
_Avoid_: agent, assistant

**Chat**:
The conversation between a sender and a Bot, identified by a server-minted id.
A fold over `stelis.ChatOpened`,
`stelis.ChatMessageReceived` and `stelis.ChatMessageSent`, so every message in both
directions is on the Log and the timeline shows it unchanged.

**Attachment**:
A file a user sends with a Chat message. The Log records its generated attachment ID,
sanitized filename, media type, and byte size; the bytes live under the ID in `config.uploads.dir`.
No filesystem path belongs in an Event. Bot-facing messages add an absolute local path, and the
bot reads the bytes with its own tools.
_Avoid_: blob event, inline preview

**Dynamic Bot template**:
A config-declared definition in `dynamicBotTemplates`, with a Zod schema for each
configurable setting, session state, Prompts, shell commands, and Tools. Creating a
Bot from a template generates a stable ID, validates its settings, and records
`stelis.DynamicBotCreated`. Names are editable display text and need not be unique.
Each instance stores an avatar ID, randomly assigned at creation when omitted. Editing
an instance records `stelis.DynamicBotUpdated`; its ID and existing Chats stay the same.
The host replays creation and update Events to restore the latest settings.
Updates require the version the editor loaded, so stale saves cannot overwrite later edits.
Changing the template invalidates session reuse, including after a restart. Each Run
records the template generation it started with; edits within one template keep that generation.
Each instance can override the new-session and reopened-session Prompts with text that
interpolates resolved state fields. Command previews use the session builders with example
Chat data, without spawning a process or recording an Event.
The host rebuilds these Bots from the Log at startup. Templates have no Connections;
their instances receive messages through the Chat API.
_Avoid_: conversation, thread

**Bot session**:
One Run of the reserved `stelis.bot.session` task, claimed under `bot:<id>` with the Chat
id as correlation and the triggering message as causation. One at a time per Chat: a message
arriving while one runs is queued in memory in Log order, or handed to a session waiting on
`stelis_say` with `wait: true`. Its exit code is its Outcome.
_Avoid_: agent session (when a Bot's is meant)

**Tool**:
A Command or a Workflow with a Command Trigger that a Bot may call. The Bot sends the
Command with input its schema validates. A Command Tool returns its status, caused Events
and optional handler result directly; the result is retained in memory. A Workflow Tool
returns an instance ID for inspecting its durable Outcome. Use Command Tools for reads and
single decisions, Workflow Tools for Steps. A Workflow triggered by an Event cannot be a
Tool, and the loader rejects one.
_Avoid_: function, skill

**Task log**:
Everything a Run wrote, recorded in Postgres as it was written. Diagnostics rather than
history, with no Envelope and nothing folding it, so it lives in its own `task_logs` table
beside the Log, keyed by task id. It outlives the run's terminal and the process that
hosted it, so a task worked two restarts ago is still readable.
_Avoid_: event log, audit trail

**UI**:
A browser Participant: a Projection with views that send Commands, and emit an Event only
when the UI is its source.

**Dashboard**:
The built-in UI shipped with stelis. A UI like any other, declared in config and not
special-cased.

**Registry**:
The record of Events, Commands and Tasks, the source of truth for what may be appended,
sent and dispatched. The config's declarations plus the System events and System tasks the
framework registers itself.

**Template**:
A scaffolded starter project (`minimal`).
