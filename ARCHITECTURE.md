# Stelis architecture

Stelis is an event-sourcing orchestration framework. A project's `config.ts`
declares its events, commands, handlers, workflows, tasks, bots, and UIs.
`stelis start` assembles them into one Node process backed by Postgres.

The central contract is simple: participants read events to derive state, then
send commands to request work or emit events to record facts. Agent sessions are
one kind of external worker; the core also supports scripts and human operators.

## System boundary

```mermaid
flowchart LR
    UI["Browser UIs<br/>Dashboard and project apps"]
    CLI["CLI and scripts"]
    Workers["External workers<br/>Agent sessions and processes"]
    Config["Project config<br/>and plugin definitions"]
    Runtime["Stelis<br/>One Node process"]
    DB[("Postgres<br/>Event log and task logs")]
    Files["Local files<br/>Chat attachments"]

    Config -.->|Composes| Runtime
    UI -->|HTTP commands| Runtime
    Runtime -->|SSE events| UI
    CLI <-->|HTTP API| Runtime
    Workers <-->|MCP or HTTP| Runtime
    Runtime <-->|Persist and read| DB
    Runtime <-->|Store and read| Files
```

The dashboard uses the same API as project UIs. Each configured UI gets a Vite
server; its application code runs in the browser. SSE carries event history and
live updates so browser projections can derive their own state. WebSockets carry
interactive terminal input and output for hosted processes.

Plugins merge their definitions into the host's config and share its runtime and
log. The bundled Discord plugin uses handlers and workflows to communicate with
Discord. The host owns the database connection and API port.

## Inside the runtime

```mermaid
flowchart TB
    API["HTTP API and MCP adapter"]
    Services["Task and chat services"]
    Log["EventLog<br/>Validation, history, live bus"]
    Store[("EventStore<br/>Postgres")]
    Router["Handlers and workflows<br/>Trigger routing and decisions"]
    Views["Projections<br/>Task board and chat board"]
    Hosts["Process hosts<br/>Workflow steps and bot sessions"]

    API -->|Commands and events| Log
    API -->|Task and chat operations| Services
    Services -->|Lifecycle events| Log
    Log <-->|Append and read| Store
    Log -->|Live triggers| Router
    Router -->|Fold history and emit events| Log
    Log -->|Replay and live events| Views
    Views -->|Current state| Services
    Router -->|Execute workflow steps| Hosts
    Services -->|Start bot sessions| Hosts
    Hosts -->|Report run outcomes| Services
```

These boxes group responsibilities, not separate deployments:

- `EventStore` persists the ordered log. `EventLog` validates payloads, adds
  identity and lineage, and publishes entries to its in-memory bus after commit.
- Handlers make decisions in response to triggers. Workflows also coordinate
  awaited steps, with per-workflow concurrency controls and optional cron triggers.
- Task and chat boards are projections rebuilt from events. Services use those
  boards to validate operations and record new facts.
- Process hosts start external processes for workflow steps and bot sessions.
  Their terminal output is stored separately in Postgres as task logs.

A Task defines the work contract. A Run is one dispatch of that Task, followed by
a Claim and an Outcome. Workflow steps and bot sessions use built-in Task types;
projects can also declare Tasks for independently hosted workers.

## A command becomes visible state

```mermaid
sequenceDiagram
    participant UI as Browser UI
    participant API as HTTP API
    participant Log as EventLog + Postgres
    participant Handler as Handler or workflow

    UI->>API: Send command
    API->>Log: Validate and append command
    Log-->>Handler: Deliver committed command
    Handler->>Log: Fold events needed for the decision
    Log-->>Handler: Derived state
    Handler->>Log: Emit resulting events
    Log-->>API: Publish committed events
    API-->>UI: Stream events over SSE
    Note over UI: Fold events into a projection and render
```

This shows a successful command that emits events. Each command has exactly one
Handler or Workflow; an event can trigger several. Commands and events share the
same log, but projections read only events by default. Sending a command records
the request before its handler runs; callers can optionally wait for its outcome.

When a handler dispatches a Task, the log records a Run. A worker claims it,
performs the work, and reports an Outcome through HTTP or MCP. Hosted workflow
steps can also finish from their process exit code. Outcome events update the
board and can trigger further work.

## State and restart behavior

| State                                                | Where it lives                    | After a restart                                                 |
| ---------------------------------------------------- | --------------------------------- | --------------------------------------------------------------- |
| Events, commands, Run lifecycle, chat history        | Postgres event log                | Available for replay                                            |
| Task and chat boards, browser projections            | Memory, derived from events       | Rebuilt from history                                            |
| Active workflow execution and pending trigger queues | Runtime memory                    | In-flight workflows are abandoned; execution does not resume    |
| Hosted step and bot processes                        | Child processes managed by Stelis | Interrupted Runs are failed during shutdown or startup recovery |
| Task terminal output                                 | Postgres `task_logs`              | Available for inspection                                        |
| Attachment bytes                                     | Local upload directory            | Remain on disk; the event log stores their metadata             |

History replay reconstructs state without rerunning past handlers or workflow
triggers. The live bus belongs to the current process. This architecture assumes
one runtime coordinates a project; sharing Postgres alone does not create a
distributed worker scheduler.

## Where to look in the code

| Area                                       | Entry point                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------- |
| Runtime assembly and startup               | [`stelis/src/cli/start.ts`](stelis/src/cli/start.ts)                               |
| Project config and plugin composition      | [`stelis/src/config/`](stelis/src/config/)                                         |
| Persistence and live event delivery        | [`stelis/src/event-store/`](stelis/src/event-store/)                               |
| Tasks, handlers, workflows, and scheduling | [`stelis/src/tasks/`](stelis/src/tasks/)                                           |
| Bots, chats, and attachments               | [`stelis/src/bots/`](stelis/src/bots/)                                             |
| Workflow process hosting                   | [`stelis/src/runs/`](stelis/src/runs/)                                             |
| HTTP and MCP boundaries                    | [`stelis/src/server/`](stelis/src/server/), [`stelis/src/mcp/`](stelis/src/mcp/)   |
| Browser client and dashboard               | [`stelis/src/react/`](stelis/src/react/), [`stelis/dashboard/`](stelis/dashboard/) |
| Integration and example projects           | [`plugins/discord/`](plugins/discord/), [`templates/`](templates/)                 |

See the [domain vocabulary](stelis/UBIQUITOUS_LANGUAGE.md) for precise terms and
the [README](README.md) for configuration and API details.
