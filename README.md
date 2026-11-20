# Stelis

Stelis is a TypeScript framework for coordinating scripts and AI agents.
It records what happens in Postgres and uses that history to drive work and update UIs.

## How it works

- **Define your project in `config.ts`.** Register events, commands, command
  handlers, process managers, and any bots or UIs you need.
- **Send a command to request work.** Exactly one command handler receives it,
  reads the history it needs, and decides what to do. The log records how the
  command ended: handled, rejected, or failed.
- **Record facts as events.** Events and commands go into one append-only log,
  and a command handler appends every event your project defines. For example,
  `AddNote` requests a change; `NoteAdded` records it. Each entry's envelope
  `timestamp` is when it was appended.
- **Run long work inside the handler.** A handler's steps can run shell
  commands or agent sessions. A step resolves with what the command did, such
  as its exit code and output, and throws only when stelis cancelled it.
- **Run CLI commands and Claude Code sessions with stelis commands.** A
  handler runs a command line by sending `stelis.ExecuteCliCommand`, which
  answers with its exit code and output. A session type in `sessionTypes`
  names a kind of Claude Code session and its prompt, model, effort and
  permission mode. A handler starts or resumes a session of a type by sending
  `stelis.RunAgentSession`; stelis builds the `claude` command with the
  project's MCP tools and answers when Claude ends its turn, with its last
  message. The chat's Runs screen lists every run of the two commands in one
  list, the latest started first. Each row shows the command's name and how long
  ago it started, then a session's type, model and effort with the Claude Code
  icon, or a CLI command's command line with a terminal icon. Clicking a run
  opens its terminal, with the payload of the command that started it on
  request below. A type's prompt, model, effort and permission mode can be changed
  under Settings.
- **React to events and schedules with process managers.** A process manager
  starts from an event or a cron schedule and reacts by sending commands. It
  never appends events itself.
- **Build screens from events.** UIs replay events to calculate their current
  state, then receive live updates. This derived state is called a projection.
  A UI changes state only by sending commands; the server refuses events
  posted from a browser.

For example: click “Add note” → send a command → the handler records `NoteAdded`
→ the UI receives the event and displays the note.

A process manager on a cron sends a command, and that command's handler decides
whether anything happened:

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

A projection that many handlers read can be kept on the server, so each
`getState` folds only the events appended since the last read:

```ts
export default {
  events,
  commands,
  handlers: [addTodo, editTodo],
  cacheProjections: [todoList],
} satisfies StelisConfig;
```

The server builds each listed state when it starts and keeps it in memory, so a
restart builds it again. `getState` returns a copy, so the state must be plain
data: objects, arrays, `Map`, `Set` and `Date`.

A UI's page folds the log too. Listing projections under `snapshots` in its `ui`
entry lets the page start from their state instead of replaying the whole log:

```ts
import { chatSnapshots } from "stelisjs";

ui: [{ port: 1236, entrypoint: "./ui/app", snapshots: { page, ...chatSnapshots } }],
```

The server folds them once when it starts, and the page's stream begins with
them, followed by only the entries appended since. A store reads its state with
`createStore({ ..., snapshot: "page" })`; `chatSnapshots` holds what `<Chat>`
reads. The state must be plain JSON: no `Map`, `Set` or `Date`.

## What runs

- One Node process hosts the API, event delivery, command handlers, and process managers.
- Postgres stores the event history and run output.
- Your UIs connect through HTTP and live event streams.
- Optional bots run external agent sessions and use tools through MCP. Plugins add integrations such as Discord.

## Try it

You need Node 24+, pnpm, and Postgres. The starter includes Docker Compose for
Postgres. Its recipe assistant also needs an authenticated Claude CLI.

```bash
npm install -g stelisjs
stelis create my-project
cd my-project
pnpm install
docker compose up -d
pnpm stelis start
```

Open the starter's cookbook app at [localhost:1236](http://localhost:1236).

## Limitations

- The API has no authentication and is intended for local use.
- Events and run history survive restarts. Commands and process managers in flight when the server stops do not resume.
- Event schema versioning and migration tooling are not built in.

MIT license.
