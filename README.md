# Stelis

Stelis is a TypeScript framework for coordinating scripts and AI agents. It records commands and events in a log, kept in a SQLite file in the project, and uses that log to drive work and update UIs.

Terms are defined in [stelis/UBIQUITOUS_LANGUAGE.md](stelis/UBIQUITOUS_LANGUAGE.md); the code layout is in [stelis/ARCHITECTURE.md](stelis/ARCHITECTURE.md).

## Start a project

You need Node 24+, pnpm, and an authenticated Claude CLI for the agents.

```bash
npm install -g stelisjs
stelis create my-project
cd my-project
pnpm install
pnpm stelis start
```

To run some handlers and process managers on a machine that has the repository and the tools, list them under `groups`, start the API process, then start each group with the same `STELIS_TOKEN`:

```bash
STELIS_TOKEN=… pnpm stelis start --api local
STELIS_TOKEN=… pnpm stelis start macOs --name laptop
```

A group reaches the API process at `http://localhost:<port>`; set `STELIS_API_URL` to reach it elsewhere.

## Work on Stelis

```bash
pnpm install
pnpm build
pnpm lint
pnpm test
pnpm test:integration
pnpm test:cloudflare
```

The starter projects live in `templates/`.

## Limitations

- The API has no authentication and is meant for local use.
- Commands and process managers in flight when the server stops do not resume.

MIT license.
