# Ubiquitous Language

## Core

| Term             | Definition                                                                                      | Aliases to avoid            |
| ---------------- | ----------------------------------------------------------------------------------------------- | --------------------------- |
| **Event**        | A fact that happened, recorded in the Log, defined by a name and a payload                       | Message, notification       |
| **Envelope**     | The framework-owned metadata every Event carries: identity, lineage, routing, origin             | Headers                     |
| **Log**          | The single, globally ordered, append-only history of all Events                                  | Journal, queue              |
| **Stream**       | A named sequence of Events for one aggregate (e.g. a GitHub issue), ordered by Version within the Log | Partition, aggregate id |
| **Version**      | An Event's 1-based position within its Stream; the basis for optimistic concurrency               | Revision, sequence number   |
| **Expected version** | The Version a writer believes its Stream is at; the store rejects the append if the Stream has moved past it | — |
| **Bus**          | The live, in-memory fan-out of newly appended Events to running Participants                     | Broker                      |
| **Participant**  | Anything that folds the Log into state and emits Events                                          | Worker, consumer, subscriber |
| **Projection**   | State derived by folding Events through a pure reducer                                           | View model, read model, cache |
| **System event** | An Event the framework emits itself (`orchid.*` namespace) recording lifecycle facts             | Internal event, meta event  |
| **Registry**     | The record of Events and Tasks — what may be appended and dispatched: the config's declarations plus the System events and System tasks the framework registers itself | Schema list |

## Lineage

| Term            | Definition                                                                      | Aliases to avoid |
| --------------- | ------------------------------------------------------------------------------- | ---------------- |
| **Causation**   | The link from an Event to the one message that directly caused it               | Parent           |
| **Correlation** | The grouping of all Events descending from one initial Event                    | Session, trace   |
| **Story**       | Everything sharing one Correlation — the biography of one journey through the system | Run, saga        |

## Tasks

| Term                 | Definition                                                                                   | Aliases to avoid      |
| -------------------- | --------------------------------------------------------------------------------------------- | --------------------- |
| **Task**             | An external work item: a contract (input schema + Outcome events, and a Prompt where prose is needed) fulfilled by an outside process | Job, handler          |
| **Run**              | One dispatched execution of a Task — what the board folds per task id: queued while pending, running from its Claim to its Outcome | Execution, instance, task (unqualified) |
| **Claim**            | Atomically taking responsibility for a pending Task                                            | Lock, assign          |
| **Prompt**           | What a claimed Task tells its worker, written by the Task itself, run by the server and carried in the Claim. Optional — a Task whose type and input are the whole brief has none | Instructions, template |
| **System task**      | A Task the framework defines and registers itself, under the reserved `orchid.*` namespace, and that a user never declares in config. The Ask is today's only one | Internal task, meta task |
| **Ask**              | A built-in Task carrying questions from an Agent session to a human, dispatched against the Task that raised them | Clarification         |
| **Answer**           | The human's response to an Ask, one value per question key, returned as the Ask's Outcome      | Reply                 |
| **Outcome**          | The terminal completion of a Task — success or failure — announced by its Outcome event        | Result                |
| **Outcome event**    | The user-defined Event a Task emits on completion                                              | Callback event        |
| **Agent session**    | An external LLM session working a claimed Task, reporting back through the CLI. Outlives orchid restarts when a human hosts it; a Task session's does not | Bot, worker           |
| **Orphaned outcome** | An Outcome whose Pipeline instance no longer exists; the work is kept, a human re-triggers     | Lost result           |
| **Code checkpoint**  | The before/after snapshot of a Target repository's changed files tied to a Task                | Diff, snapshot        |
| **Base SHA**         | The commit a Task's Code checkpoints are measured from — HEAD at Claim time                    | Start commit          |

## Orchestration & periphery

| Term                  | Definition                                                                    | Aliases to avoid        |
| --------------------- | ------------------------------------------------------------------------------ | ----------------------- |
| **Pipeline**          | A state machine that reacts to Events by dispatching Tasks                     | Workflow, saga          |
| **Pipeline instance** | One running occurrence of a Pipeline, spawned by a Trigger event               | Actor (unqualified)     |
| **Actor**             | The xstate runtime object that backs a Pipeline instance: holds the machine's live state and receives forwarded machine events. The runtime primitive, not the domain concept — say *Pipeline instance* in domain talk, *Actor* only when speaking about the xstate layer | Pipeline instance (in domain talk) |
| **Dispatch metadata** | The lineage stamped onto a dispatched Task's Envelope — `pipelineId`, `correlationId`, `origin`, `causationId`. Carried by the `tasks` registry orchid re-binds per Pipeline action (seeded at spawn + the event being handled); an unbound Task (imported directly) carries none, so it is a root Event | Scope                   |
| **Bound task**        | A Task from `config.tasks` re-bound to a Pipeline action's scope, so calling it stamps Dispatch metadata automatically; the same Task imported directly is unbound and dispatches a root Event | —                       |
| **Trigger**           | The Event type whose arrival spawns a new Pipeline instance                    | Subscription            |
| **Task session**      | An orchid-owned PTY running an Agent session on one claimed Task; spawned at dispatch, closed on the Task's Outcome, its terminal kept to read afterwards | Worker, terminal (unqualified), process |
| **Cron script**       | A config-declared schedule and script (`crons`), keyed by the task type its Runs appear under: each matching minute dispatches one Run, the script works it, its exit code is the Outcome. The one place orchid dispatches on its own clock | Cron job, scheduled task, feeder |
| **Task log**          | Everything a Task session wrote, recorded in Postgres (`task_logs`) as it was written. Diagnostics, not history: keyed by Task id, read back rather than folded, and outliving both the PTY and the process that hosted it | Event log, audit trail |
| **UI**                | A browser Participant: a Projection with views that can also emit Events       | Frontend, app           |
| **Dashboard**         | The built-in UI shipped with orchid; declared in config like any other UI      | Admin panel             |
| **Orchid project**    | The directory holding config, events, tasks, pipelines, and UIs                | Repo (unqualified)      |
| **Target repository** | The git repository an Agent session works in, measured by Code checkpoints     | Repo (unqualified)      |
| **Template**          | A scaffolded starter project (`minimal`, `dev-workflow`)                       | Example, boilerplate    |

## Relationships

- Every **Event** belongs to exactly one **Stream** — the unversioned default `$all` when none is named — and, on a named Stream, carries a 1-based **Version**
- Every **Event** belongs to exactly one **Story**; **Causation** links form a tree inside it
- A **Pipeline instance** is spawned by exactly one **Trigger** Event and is backed by exactly one **Actor**
- A **Task** is the contract; each dispatch creates one **Run** of it — queued until its **Claim**, closed by its **Outcome**
- A **Task** is dispatched by at most one **Pipeline instance** — or none (a standalone Task)
- A **Task** dispatched from a **Pipeline instance** carries **Dispatch metadata** it assembles from its context and the current event; a standalone **Task** passes none and becomes a root Event
- A **Task** declares one **Outcome event** per outcome kind (success / fail)
- An **Ask** is a **Task** naming the Task that raised it as its parent; a Task's **Outcome** abandons any Ask still pending against it
- One **Ask** carries as many questions as the **Agent session** can pose at once; questions whose wording depends on an **Answer** go in a later Ask
- A **Task session** hosts one **Agent session** on exactly one **Task**; the Task's **Outcome** closes the session, and a Task it leaves claimed with no Outcome is released back to pending
- A **Task session**'s output is recorded as the **Task log** of the Task it works; the log survives the session, so a Task worked in an earlier `orchid start` can still be read
- A **Cron script** dispatches one **Run** per matching minute — skipped while its previous Run is open, never queued — and that Run's terminal and **Task log** read like any Task session's; a Run a restart interrupts is failed, never released
- A **Code checkpoint** belongs to exactly one **Task** and one **Target repository**, in phases (claim, success/fail) measured from its **Base SHA**
- A **Pipeline instance**, an **Agent session**, and a **UI** are all **Participants**; the **Dashboard** is a **UI**
- The **Log** is history to replay; the **Bus** is live delivery — nothing is delivered *from* the Log

## Example dialogue

> **Dev:** "If I restart `orchid start` while an **Agent session** is mid-rebase, is the work gone?"
>
> **Domain expert:** "No. The **Pipeline instance** dies — that's deliberate — but the **Task** survives, because its lifecycle is **System events** in the **Log**. When the agent later reports its **Outcome**, the **Outcome event** lands as an **orphaned outcome** and the dashboard flags it for a human to re-trigger."
>
> **Dev:** "And how does a **UI** show what the agent changed, without git access?"
>
> **Domain expert:** "Through **Code checkpoints**. At **Claim** we record the **Base SHA** and the already-dirty files of the **Target repository**; at the **Outcome** we record commits and after-versions. The **UI** folds those **System events** in its **Projection** and fetches the file contents by reference."
>
> **Dev:** "So the dashboard has special access to all this?"
>
> **Domain expert:** "None. The **Dashboard** is a **UI** like any other — same **Projection** over the same stream, same emit path. The only difference is where its code ships from."

## Flagged ambiguities

- **"worker"** was used for the unifying concept but also looms in future scheduling vocabulary (`maxWorkers`, auto-spawned workers). Canonical term for the unifying concept: **Participant**. Reserve *worker* for the future scheduling feature.
- **"event"** is overloaded across layers: an orchid **Event** (in the Log) versus an xstate *machine event* (what a Pipeline's machine receives). They meet — a forwarded Event becomes a machine event with the same name — but they are different objects. Say **Event** for the Log's, "machine event" when speaking xstate.
- **"repo"** meant two different directories in the code-checkpoint discussion: the **Orchid project** (where config and `.changes/` live) and the **Target repository** (where the agent works). Always qualify.
- **"dispatch"** originally suggested command-bus vocabulary ("fire-and-forget command dispatch" in the first sketch). There are no commands in orchid — dispatching is just *calling a Task*, which records a pending work item. Avoid "command" entirely.
- **"Story"** was coined mid-design and never explicitly ratified — it names the correlation group well, but if it doesn't stick, "correlation group" is the fallback.
- **"run"** unqualified could mean a **Run** (one dispatched execution of a Task) or the informal "one run through the system" that **Story** names. Say **Run** only for the Task execution; a Story typically spans several Runs. The code still keys a Run by its task id and folds it as task state — the split is vocabulary-first.
