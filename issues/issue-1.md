# Issue 1 — Repo bootstrap & tooling

## Goal

A working `event-orchid` package skeleton: installable, buildable, testable — the foundation every later issue builds on.

## Context

plan.md §2 (repo & packaging), §3 (stack). One repo, one npm package `event-orchid`, CLI binary `orchid`, ESM-only, Node ≥ 24, pnpm, vitest.

## Scope / Deliverables

- `package.json`:
  - `"name": "event-orchid"`, `"type": "module"`, `"engines": { "node": ">=24" }`
  - `"bin": { "orchid": "./dist/cli/index.js" }` (placeholder CLI that prints version for now)
  - `"exports"` map with `"."`, `"./react"`, `"./dashboard"` entries (stubs for now; `./react` and `./dashboard` will ship as source in later issues)
  - deps: `zod` (v4), `xstate` (v5), `pg`, `commander`; devDeps: `typescript`, `vitest`, `@types/node`, `@types/pg`
  - `"files"` including `dist/`, `templates/`, dashboard source (placeholders fine)
- `tsconfig.json` for the library: `module`/`moduleResolution` NodeNext, `strict`, `target` ES2023+, output to `dist/`. The library is compiled with `tsc`; only templates and dashboard ship as source (later issues).
- `vitest.config.ts` with two projects: `unit` (no I/O) and `integration` (requires Postgres).
- `docker-compose.yml` at repo root: single postgres service (`orchid`/`orchid`/`orchid` on 5432) used by dev and integration tests.
- `src/` skeleton: `src/index.ts` (empty public export barrel), `src/cli/index.ts` (placeholder bin with shebang).
- `.gitignore` (node_modules, dist, `.changes/`), stub `README.md`.
- `pnpm build` (tsc), `pnpm test` (vitest unit project), `pnpm test:integration` scripts.

## Out of scope

Any real functionality; CI; publishing config polish (issue 24).

## Acceptance criteria

- `pnpm install && pnpm build` succeeds from a clean checkout.
- `node dist/cli/index.js --version` prints the package version.
- `pnpm test` runs (a trivial smoke test passes).
- `docker compose up -d` brings up Postgres and `pnpm test:integration` can connect to it (one trivial `SELECT 1` test).

## Depends on

Nothing.
