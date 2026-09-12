# Ubiquitous language

## Core

| Term             | Definition                                                                                      | Aliases to avoid            |
| ---------------- | ----------------------------------------------------------------------------------------------- | --------------------------- |
| **Event**        | A fact that happened, recorded in the Log, defined by a name and a payload                       | Message, notification       |
| **Command**      | A request for exactly one handler to act, recorded in the Log beside Events under `kind: "command"`; handled by one Handler or Workflow, invisible to Projections unless asked for, answered by `stelis.CommandRejected` when its handler fails before appending anything | Request, message, action, event |
| **Envelope**     | The framework-owned metadata every Event and Command carries: kind, identity, lineage, routing, origin | Headers                |
| **Log**          | The single, globally ordered, append-only history of all Events and Commands                     | Journal, queue              |
| **Stream**       | A named sequence of Events for one aggregate (e.g. a GitHub issue), ordered by Version within the Log | Partition, aggregate id |
| **Version**      | An Event's 1-based position within its Stream; the basis for optimistic concurrency               | Revision, sequence number   |
| **Expected version** | The Version a writer believes its Stream is at; the store rejects the append if the Stream has moved past it | none |
| **Bus**          | The live, in-memory fan-out of newly appended Events to running Participants                     | Broker                      |
| **Participant**  | Anything that folds the Log into state and writes back: a Command it sends, or an Event it is the source of | Worker, consumer, subscriber |
| **Projection**   | State derived by folding Events through a pure reducer                                           | View model, read model, cache |
| **System event** | An Event the framework emits itself (`stelis.*` namespace) recording lifecycle facts             | Internal event, meta event  |
| **Registry**     | The record of Events, Commands and Tasks, meaning what may be appended, sent and dispatched: the config's declarations plus the System events and System tasks the framework registers itself | Schema list |
| **Connector**    | A provider adapter hosted by `stelis start` that imports external activity as typed Events and sends provider-specific responses | Listener, bot process |
| **Connection**   | One configured external identity and its credentials; one Discord Connection is one bot and one shared Gateway client | Connector instance |
| **Source subscription** | A stable named filter on a Connector whose typed Event definition acts as a Handler or Workflow Trigger | Listener |
| **Receipt**      | An imported source Event on a message-specific Stream, appended at expected Version 0 so one source item lands once per source subscription | Dedup row |
| **History checkpoint** | The upper boundary of an external history interval scanned completely; import progress, never Workflow completion | Last message, read position |

## Lineage

| Term            | Definition                                                                      | Aliases to avoid |
| --------------- | ------------------------------------------------------------------------------- | ---------------- |
| **Causation**   | The link from an Event to the one message that directly caused it               | Parent           |
| **Correlation** | The grouping of all Events descending from one initial Event                    | Session, trace   |
| **Story**       | Everything sharing one Correlation, the biography of one journey through the system | Run, saga        |

## Tasks

| Term                 | Definition                                                                                   | Aliases to avoid      |
| -------------------- | --------------------------------------------------------------------------------------------- | --------------------- |
| **Task**             | An external work item fulfilled by an outside process: a contract of input schema, Outcome events, and a Prompt where prose is needed | Job, handler          |
| **Run**              | One dispatched execution of a Task, what the board folds per task id: queued while pending, running from its Claim to its Outcome | Execution, instance, task (unqualified) |
| **Claim**            | Atomically taking responsibility for a pending Task                                            | Lock, assign          |
| **Prompt**           | What a claimed Task tells its worker, written by the Task itself, run by the server and carried in the Claim. Optional, since a Task whose type and input are the whole brief has none | Instructions, template |
| **System task**      | A Task the framework defines and registers itself, under the reserved `stelis.*` namespace, and that a user never declares in config. The Ask is today's only one | Internal task, meta task |
| **Ask**              | A built-in Task carrying questions from an Agent session to a human, dispatched against the Task that raised them | Clarification         |
| **Answer**           | The human's response to an Ask, one value per question key, returned as the Ask's Outcome      | Reply                 |
| **Outcome**          | The terminal completion of a Task, success or failure, announced by its Outcome event        | Result                |
| **Outcome event**    | The user-defined Event a Task emits on completion                                              | Callback event        |
| **Agent session**    | An external LLM session working a Run and reporting through MCP tools. Its host supplies the Run ID. Outlives stelis restarts when a human hosts it; one inside a Workflow Step does not | Bot, worker           |
| **MCP adapter**      | The stateless Streamable HTTP boundary at `/mcp` that maps eight agent tools to TaskService and ChatService operations and keeps no connection-scoped Run context | Agent runtime, scheduler |
| **Orphaned outcome** | An Outcome whose Workflow instance no longer exists; the work is kept, a human re-triggers | Lost result           |

## Orchestration and periphery

| Term                  | Definition                                                                    | Aliases to avoid        |
| --------------------- | ------------------------------------------------------------------------------ | ----------------------- |
| **Workflow**          | An imperative async handler that reacts to one Trigger by running Steps in sequence | Script, saga  |
| **Workflow instance** | One running occurrence of a Workflow, spawned by a Trigger event; its id travels in the Envelope's `workflowId` field under a `workflow:<name>` origin. Memory-only: a restart abandons it. A `maxConcurrent` on the Workflow caps how many run at once; further Triggers queue in memory and show as `queued` | none                    |
| **Step**              | One `execute` call inside a Workflow handler: a Run of the reserved `stelis.workflow.step` System task, worked by the process it spawns. Exit code as Outcome without a `result` schema; the process's explicit completion report with one | Stage, action           |
| **Dispatch metadata** | The lineage stamped onto a dispatched Task's Envelope: `workflowId`, `correlationId`, `origin`, `causationId`. Carried by the `tasks` registry stelis re-binds per Handler or Workflow scope, seeded at spawn plus the event being handled; a Task imported directly is unbound and carries none, so it is a root Event | Scope                   |
| **Bound task**        | A Task from `config.tasks` re-bound to a Handler or Workflow's scope, so calling it stamps Dispatch metadata automatically; the same Task imported directly is unbound and dispatches a root Event | none                    |
| **Handler**           | The light form of a Trigger's handler: one async function given `fold`, `emit` and `tasks`; no name, no Steps, no instance, listed nowhere, run under `handler:<trigger>`. A Command has exactly one; an Event may have any number, each running independently | Workflow, action, listener |
| **Fold**              | Reading the Log through a reducer from inside the process, the same reducer a UI's Projection folds with | Query, read model |
| **Trigger**           | The Event or Command type whose arrival spawns a new Workflow instance, or runs a Handler; an Event may trigger any number of Workflows and Handlers, a Command exactly one of either | Subscription            |
| **Cron script**       | A config-declared schedule and script (`crons`), keyed by the task type its Runs appear under: each matching minute dispatches one Run, the script works it, its exit code is the Outcome. The one place stelis dispatches on its own clock | Cron job, scheduled task, feeder |
| **Bot**               | A config-declared chat participant (`bots`): a persona, the shell command that runs its session, the workflows it may trigger as Tools, and the Discord Connections it listens on. A message runs a Bot session; stelis only hosts the process, the way it hosts a Step | Agent, assistant |
| **Chat**              | The conversation between a sender and a Bot, identified by a server-minted id or by the Discord channel it happens in. A fold over `stelis.ChatOpened`, `stelis.ChatMessageReceived` and `stelis.ChatMessageSent`, so every message in both directions is on the Log | Conversation, thread |
| **Bot session**       | One Run of the reserved `stelis.bot.session` type, claimed under `bot:<name>` with the Chat id as correlation and the message as causation. One at a time per Chat; later messages queue in memory or reach a waiting session. Its exit code is its Outcome | Agent session (when a Bot's is meant) |
| **Tool**              | A Workflow with a Command Trigger that a Bot may start: the Bot sends the Command with schema-validated input and waits on the instance's durable Outcome. A Workflow triggered by an Event cannot be a Tool | Function, skill |
| **Task log**          | Everything a Run wrote, recorded in Postgres, in `task_logs`, as it was written. Diagnostics, not history: keyed by Task id, read back rather than folded, and outliving both the PTY and the process that hosted it | Event log, audit trail |
| **UI**                | A browser Participant: a Projection with views that send Commands              | Frontend, app           |
| **Dashboard**         | The built-in UI shipped with stelis; declared in config like any other UI      | Admin panel             |
| **Stelis project**    | The directory holding config, events, tasks, workflows, and UIs                | Repo (unqualified)      |
| **Target repository** | The git repository an Agent session works in                                   | Repo (unqualified)      |
| **Template**          | A scaffolded starter project (`minimal`)                                       | Example, boilerplate    |

## Relationships

- Every **Event** belongs to exactly one **Stream**, the unversioned default `$all` when none is named, and on a named Stream carries a 1-based **Version**
- Every **Event** belongs to exactly one **Story**; **Causation** links form a tree inside it
- A **Command** is handled by exactly one **Handler** or **Workflow**; an **Event** by any number of them. Both share the **Log**'s one order, so a Command sits immediately before the Events its handler appends, each of which names it as **Causation**
- A **Task** is the contract; each dispatch creates one **Run** of it, queued until its **Claim** and closed by its **Outcome**
- A **Task** is dispatched from a **Workflow instance**'s or a **Handler** run's scope, or from neither, which is a standalone Task
- A **Task** dispatched from a **Workflow instance** or a **Handler** run carries **Dispatch metadata** assembled from that scope; a standalone **Task** passes none and becomes a root Event
- A **Task** declares one **Outcome event** per outcome kind, success or fail
- An **Ask** is a **Task** naming the Task that raised it as its parent; a Task's **Outcome** abandons any Ask still pending against it
- One **Ask** carries as many questions as the **Agent session** can pose at once; questions whose wording depends on an **Answer** go in a later Ask
- A **Run**'s output is recorded as the **Task log** of the Task it works; the log survives the Run, so a Task worked in an earlier `stelis start` can still be read
- A **Cron script** dispatches one **Run** per matching minute, skipped while its previous Run is open and never queued, and that Run a restart interrupts is failed, never released
- A **Workflow instance** runs its **Steps** one await at a time; each Step is a **Run**, and a Step a restart or shutdown interrupts is failed, never released
- A **Workflow instance**, an **Agent session**, and a **UI** are all **Participants**; the **Dashboard** is a **UI**
- The **Log** is history to replay; the **Bus** is live delivery. Nothing is delivered *from* the Log
- A **Connector** appends one Event per **Receipt** and the Bus delivers it to every Handler and Workflow using that **Source subscription**
- A **History checkpoint** advances only after a complete scan; live delivery creates Receipts without moving it

## Example dialogue

> **Dev:** "If I restart `stelis start` while an **Agent session** is mid-rebase, is the work gone?"
>
> **Domain expert:** "No. The **Workflow instance** dies, which is deliberate, but the **Task** survives, because its lifecycle is **System events** in the **Log**. When the agent later reports its **Outcome**, the **Outcome event** lands as an **orphaned outcome** and the dashboard flags it for a human to re-trigger."
>
> **Dev:** "So the dashboard has special access to all this?"
>
> **Domain expert:** "None. The **Dashboard** is a **UI** like any other: same **Projection** over the same stream, same write path. The only difference is where its code ships from."

## Flagged ambiguities

- **"worker"** was used for the unifying concept but also looms in future scheduling vocabulary (`maxWorkers`, auto-spawned workers). Canonical term for the unifying concept: **Participant**. Reserve *worker* for the future scheduling feature.
- **"repo"** meant two different directories: the **Stelis project** (where config lives) and the **Target repository** (where the agent works). Always qualify.
- **"dispatch"** and **"send"** name different acts. Dispatching is *calling a Task*, which records a pending work item for an outside process to work. Sending is *issuing a Command*, which one Handler or Workflow handles in-process. A Task is never sent and a Command is never dispatched.
- **"Story"** was coined mid-design and never explicitly ratified. It names the correlation group well, but if it doesn't stick, "correlation group" is the fallback.
- **"run"** unqualified could mean a **Run** (one dispatched execution of a Task) or the informal "one run through the system" that **Story** names. Say **Run** only for the Task execution; a Story typically spans several Runs. The code still keys a Run by its task id and folds it as task state; the split is vocabulary-first.
