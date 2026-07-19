# Orchid

A general-purpose event-sourcing orchestration framework. Every participant folds the
event stream into state and emits events; named roles (feeder, pipeline, task, UI) are
flavors of that one contract.

## Language

### Core

**Event**:
A fact that happened, recorded in the Log. Users define its name and payload; the
framework owns its Envelope.
_Avoid_: message, notification

**Envelope**:
The framework-owned metadata every Event carries: identity, lineage (causation,
correlation), routing (pipeline, task), and origin.
_Avoid_: headers, metadata (unqualified)

**Log**:
The single, globally ordered, append-only history of all Events. It is a record to
replay, never a delivery mechanism.
_Avoid_: journal, queue, stream

**Bus**:
The live, in-memory fan-out of newly appended Events to running Participants. Delivery,
not history.
_Avoid_: broker, event bus (when the Log is meant)

**Participant**:
Anything that folds the Log into state and emits Events — feeders, pipelines, agent
sessions, UIs.
_Avoid_: worker, consumer, subscriber

**Projection**:
State derived by folding Events through a pure reducer. Rebuilt from the Log at any
time; owns no facts of its own.
_Avoid_: view model, cache

**System event**:
An Event emitted by the framework itself (reserved `orchid.*` namespace) recording
lifecycle facts such as task transitions and code checkpoints.
_Avoid_: internal event, meta event

### Lineage

**Causation**:
The link from an Event to the one message that directly caused it. Walking causation
backwards reconstructs exactly why something happened.

**Correlation**:
The grouping of all Events descending from one initial Event, regardless of how many
pipelines or tasks the chain crosses.

**Story**:
The informal name for everything sharing one Correlation — the complete biography of one
run through the system.

### Tasks

**Task**:
An external work item: a contract (input schema plus Outcome events) that some outside
process fulfills. Never code orchid executes itself.
_Avoid_: job, handler

**Preset**:
A specialization of a Task by partial application, overriding its prompt, context, or
Outcome events.
_Avoid_: variant, subtask

**Claim**:
Atomically taking responsibility for a pending Task. Bookkeeping, not a gate — completion
is accepted from any non-terminal state.

**Ask**:
A blocking question from an Agent session to a human, tied to a Task. The session waits;
the Answer resumes it in place.
_Avoid_: clarification, decision request

**Answer**:
The human response that resolves an Ask.

**Outcome**:
The terminal completion of a Task — success or failure — announced by emitting the Task's
mapped Outcome event.

**Outcome event**:
The user-defined Event a Task emits on completion or Ask, declared per Task (and
overridable per Preset).

**Agent session**:
An external LLM session (e.g. claude) working a claimed Task and reporting back through
the CLI. It outlives orchid restarts.
_Avoid_: bot, worker

**Orphaned outcome**:
An Outcome whose Pipeline instance no longer exists (it died in a restart). The work is
kept; a human re-triggers.

**Code checkpoint**:
The before/after snapshot of a repository's changed files tied to a Task, taken at Claim
and at Outcome, so UIs can show what changed.

**Base SHA**:
The commit a Task's Code checkpoints are measured from — HEAD at Claim time.

### Orchestration

**Pipeline**:
A state machine that reacts to Events by dispatching Tasks. Defined once, instantiated
per Trigger.
_Avoid_: workflow, saga

**Pipeline instance**:
One running occurrence of a Pipeline, spawned by a Trigger event, addressed by its
pipeline id.

**Trigger**:
The Event type whose arrival spawns a new Pipeline instance.

### Periphery

**Feeder**:
A headless Participant that brings outside-world facts onto the Bus.
_Avoid_: watcher, poller, source

**UI**:
A browser Participant: a Projection with views that can also emit Events.

**Dashboard**:
The built-in UI shipped with orchid. A UI like any other — declared in config, not
special-cased.

**Registry**:
The config's declared record of Events and Tasks — the source of truth for what may be
appended and dispatched.

**Template**:
A scaffolded starter project (`minimal`, `dev-workflow`).
