# Architecture

Stelis is built as ports and adapters. The domain and its use cases live in `core/` and know nothing about Postgres, terminals, the file system or HTTP. Each of those lives in its own adapter under `adapters/`, and `main/` is the one place that plugs them together.

## Layout

```
stelis/src/
├── shared/       tiny helpers every layer may use
├── core/         domain + use cases + ports; no Node, no infrastructure
├── adapters/     one directory per piece of infrastructure
├── main/         builds the object graph and starts the server
├── cli/          the `stelis` binary
├── client/       Node SDK over HTTP
├── react/        React components over HTTP
├── testing/      fakes published as `stelisjs/testing`
├── index.ts      `stelisjs`
└── events.ts     `stelisjs/events`
```

Each area of `core/` has a `ports.ts` declaring the interfaces it needs from the outside world, and each adapter implements one of those ports or drives a use case over HTTP or MCP.

## Dependency rules

```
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
- `client/` and `react/` reach the server over HTTP. They may import types from `core/` but not adapters or `main/`.
- `cli/` may use `main/` to run `stelis start`, but not adapters directly.

`pnpm lint` enforces this: `eslint.config.js` has one `no-restricted-imports` block per layer, and `tsconfig.core.json` compiles `core/` and `shared/` without Node types.

## Tests

Tests sit next to the code in each directory's `tests/` folder.

- `*.test.ts` files are unit tests and run on the `testing/` fakes, with no database or PTY.
- `*.integration.test.ts` files boot `stelis/dist` against Postgres, so run `pnpm build` before them.
