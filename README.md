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
- **Start Claude Code sessions by type.** A session type in `sessionTypes`
  names a kind of session and its prompt, model, effort and permission mode. A
  handler starts or resumes a session of a type with `ctx.runSession`; stelis
  builds the `claude` command with the project's MCP tools and resolves when
  Claude ends its turn, with its last message. The chat lists the types under
  Sessions with their sessions and terminals, and saves changes to a type's
  settings.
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
  handler: async (_, { sendCommand }) => {
    await sendCommand(CheckTrunk.create({}));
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
