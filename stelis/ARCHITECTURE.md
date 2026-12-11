# Architecture

Stelis is built as ports and adapters. The domain and its use cases live in `core/` and know nothing about SQLite, Postgres, terminals, the file system or HTTP. Each of those lives in its own adapter under `adapters/`. `main/` plugs together what runs on every runtime, and each folder under `platforms/` adds what one runtime needs.

## Layout

```
stelis/src/
├── shared/       tiny helpers every layer may use
├── core/         domain + use cases + ports; no Node, no infrastructure
├── adapters/     one directory per piece of infrastructure
├── main/         builds the object graph that runs on every runtime
├── platforms/    one folder per runtime: `node/` starts the server and runs the CLI's commands, `cloudflare/` is published as `stelisjs/platforms/cloudflare`
├── cli/          the `stelis` binary
├── client/       Node SDK over HTTP
├── react/        React components over HTTP
├── testing/      fakes published as `stelisjs/testing`
├── read-model/   `defineReadModel` for each database, published as `stelisjs/read-model/<database>`
├── index.ts      `stelisjs`
├── events.ts     `stelisjs/events`
└── postgres.ts   `stelisjs/postgres`
```

Each adapter implements a port from `core/` or drives a use case over HTTP or MCP.

Next to `stelis/`, two folders build on the published API and compile into `stelis/dist`:

```
plugins/   one folder per plugin built on `definePlugin`, published as `stelisjs/plugins/<name>`
bots/      one folder per agent with the bot templates built on it, published as `stelisjs/bots/<name>`
```

## Inside core/

`core/` is split into modules: `eventsourcing` (the event log, definitions and projections everything else is built on), `bots`, `config`, `plugins`, `runs`, `sessions`, `system` (the events, commands and UI store stelis defines for itself) and `workflows`. A module holds only these folders, and only the ones it has content for:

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
cli ──► platforms/node ──────► main, adapters/*
        platforms/cloudflare ──► main, adapters/*
            ┌──────── main ────────┐
            ▼                      ▼
        adapters/*  ──────────►  core  ──►  shared
                                   ▲
cli, client, react ─── HTTP ───────┘ (types only)
testing ──► core
```

- `core/` imports only `zod`, `uuidv7`, `shared/` and itself.
- `shared/` imports no packages and no other layer.
- An adapter imports `core/` and `shared/`, never another adapter and never `main/` or `platforms/`.
- Inside `adapters/http/`, `web/` runs on every runtime: it imports no Express, `ws` or Vite, and neither `express/` nor `ui/`.
- `main/` runs on every runtime. Of the adapters it imports only `http/web/`, `sqlite/` without `node-sqlite.ts` and `log-file.ts`, and `api-client/` without `machine-socket.ts`. It imports no Express, `ws`, Vite, `pg` or `node-pty`, and no `node:` module other than `node:async_hooks` and `node:crypto`.
- `client/` and `react/` reach the server over HTTP. They may import types from `core/` but not adapters, `main/` or `platforms/`.
- `cli/` runs its commands through `platforms/node/`, and imports no adapters and no other platform.
- `plugins/` and `bots/` import `stelisjs` and its subpaths, never a file under `stelis/src`.
- `platforms/<name>/` joins `main/` to the adapters for its runtime. `platforms/node/` and `platforms/cloudflare/` do not import each other, only `cli/` imports `platforms/node/`, and `main/` imports no `platforms/`, `cli/` or `client/`.

`pnpm lint` enforces this: `eslint.config.js` has one `no-restricted-imports` block per layer, and `tsconfig.core.json` compiles `core/` and `shared/` without Node types.

## Tests

Tests sit next to the code in each directory's `tests/` folder.

- `*.test.ts` files are unit tests and run on the `testing/` fakes or a SQLite file in a temp directory, with no Postgres or PTY.
- `*.integration.test.ts` files boot `stelis/dist` against a SQLite file, or Postgres where the suite is about Postgres, so run `pnpm build` before them.
