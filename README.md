# Stelis

Stelis is a TypeScript framework for coordinating workflows, scripts, and AI agents.
It records what happens in Postgres and uses that history to drive work and update UIs.

## How it works

- **Define your project in `config.ts`.** Register events, commands, handlers,
  workflows, and any bots or UIs you need.
- **Send a command to request work.** One handler or workflow receives it, reads
  the history it needs, and decides what to do.
- **Record facts as events.** Events and commands go into one append-only log.
  For example, `AddNote` requests a change; `NoteAdded` records it.
- **Use workflows for multiple steps.** A workflow starts from a command, an
  event, or a schedule. Its steps can run shell commands or agent sessions.
- **Give outside work a Task.** Each dispatch creates a Run. A script, agent,
  or human claims it and reports success or failure.
- **Build screens from events.** UIs replay events to calculate their current
  state, then receive live updates. This derived state is called a projection.

For example: click “Add note” → send a command → the handler records `NoteAdded`
→ the UI receives the event and displays the note.

## What runs

- One Node process hosts the API, event delivery, handlers, and workflows.
- Postgres stores the event history and task output.
- The dashboard and your own UIs connect through HTTP and live event streams.
- Optional bots run external agent sessions and use tools through MCP. Plugins add integrations such as Discord.

## Try it

You need Node 24+, pnpm, and Postgres. The starter includes Docker Compose for
Postgres. Its agent workflows and chat bot also need an authenticated Claude CLI.

```bash
npm install -g stelisjs
stelis create my-project
cd my-project
pnpm install
docker compose up -d
pnpm stelis start
```

Open the dashboard at [localhost:1235](http://localhost:1235) or the starter's
notes app at [localhost:1236](http://localhost:1236).

## Limitations

- The API has no authentication and is intended for local use.
- Events and task history survive restarts. In-flight workflows do not resume.
- Event schema versioning and migration tooling are not built in.

## Read more

- [Architecture diagrams](ARCHITECTURE.md)
- [Configuration and API reference](REFERENCE.md)
- [Starter walkthrough](templates/minimal/README.md)
- [Cookbook example](templates/cookbook/README.md)
- [Discord plugin](plugins/discord/README.md)
- [Development and testing](REFERENCE.md#development)

MIT license.
