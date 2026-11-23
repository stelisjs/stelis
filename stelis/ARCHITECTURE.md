# Architecture

Stelis is built as ports and adapters. The domain and its use cases live in `core/` and know nothing about SQLite, Postgres, terminals, the file system or HTTP. Each of those lives in its own adapter under `adapters/`, and `main/` is the one place that plugs them together.

## Layout

```
stelis/src/
├── shared/       tiny helpers every layer may use
├── core/         domain + use cases + ports; no Node, no infrastructure
├── adapters/     one directory per piece of infrastructure
├── main/         builds the object graph and starts the server
├── platforms/    one folder per serverless platform that runs a group or the API, published as `stelisjs/platforms/<name>`
├── cli/          the `stelis` binary
├── client/       Node SDK over HTTP
├── react/        React components over HTTP
├── testing/      fakes published as `stelisjs/testing`
├── index.ts      `stelisjs`
├── events.ts     `stelisjs/events`
├── central.ts    `stelisjs/central`
└── postgres.ts   `stelisjs/postgres`
```

Each adapter implements a port from `core/` or drives a use case over HTTP or MCP.

## Inside core/

`core/` is split into modules: `eventsourcing` (the event log, definitions and projections everything else is built on), `bots`, `config`, `plugins`, `runs`, `sessions` and `system` (the events, commands and UI store stelis defines for itself). A module holds only these folders, and only the ones it has content for:

```
<module>/
├── events/            event definitions
├── commands/          command, query and UI command definitions
├── projections/       folds over events and the selectors that read them
├── handlers/          command and query handlers
├── process-managers/  reactions to events
├── ui/                UI stores
├── definitions/       define* helpers, the types they build, and built-in definitions
├── services/          services, hosts, registries and the functions they use
├── ports/             interfaces an adapter implements
├── errors/            error classes
└── tests/
```

The first six match the folders of an app built from a template.

## Dependency rules

```
platforms ──► main, adapters/*
            ┌──────── main ────────┐
            ▼                      ▼
        adapters/*  ──────────►  core  ──►  shared
                                   ▲
cli ──► main                       │
cli, client, react ─── HTTP ───────┘ (types only)
testing ──► core
```

- `core/` imports only `zod`, `uuidv7`, `shared/` and itself.
- `shared/` imports no packages and no other layer.
- An adapter imports `core/` and `shared/`, never another adapter and never `main/`.
- Inside `adapters/http/`, `web/` runs on every runtime: it imports no Express, `ws` or Vite, and neither `express/` nor `ui/`.
- `client/` and `react/` reach the server over HTTP. They may import types from `core/` but not adapters or `main/`.
- `cli/` may use `main/` to run `stelis start`, but not adapters directly.
- `platforms/` joins `main/` to the adapter for its platform. Nothing else imports it, and `main/` imports no `platforms/`, `cli/` or `client/`.

`pnpm lint` enforces this: `eslint.config.js` has one `no-restricted-imports` block per layer, and `tsconfig.core.json` compiles `core/` and `shared/` without Node types.

## Tests

Tests sit next to the code in each directory's `tests/` folder.

- `*.test.ts` files are unit tests and run on the `testing/` fakes or a SQLite file in a temp directory, with no Postgres or PTY.
- `*.integration.test.ts` files boot `stelis/dist` against a SQLite file, or Postgres where the suite is about Postgres, so run `pnpm build` before them.
