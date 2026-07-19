# event-orchid

A general-purpose **event-sourcing orchestration framework**. Events, tasks, pipelines,
feeders, and projections are generic primitives; the CLI binary is `orchid`.

> Status: early bootstrap. See [`plan.md`](./plan.md) for the design and
> [`issues/`](./issues/) for the implementation breakdown.

## Requirements

- Node **≥ 24** (uses native TypeScript type stripping for user config)
- [pnpm](https://pnpm.io/)
- Docker (Postgres, via `docker-compose.yml`)

## Development

```bash
pnpm install
pnpm build                 # compile the library with tsc → dist/
node dist/cli/index.js --version

pnpm test                  # unit tests (no I/O)

docker compose up -d       # start Postgres
pnpm test:integration      # integration tests (requires Postgres)
```
