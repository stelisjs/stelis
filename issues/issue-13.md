# Issue 13 — CLI foundation and `orchid start`

## Goal

The real `orchid` binary (commander) and the composed server boot: one command brings up the whole declared system.

## Context

plan.md §6 (single Node process), §13 (CLI surface), workflow.md "running" (startup printout).

## Scope / Deliverables

- Replace the issue-1 placeholder with a commander program: global `--version`/help, subcommand registration structure that later issues (14–17, 22) plug into. Shared helpers: HTTP client for the agent-facing commands (base URL resolution: `--server` flag > `ORCHID_URL` env > read `port` from `./config.ts` if present > `http://localhost:1234`), consistent error printing + exit codes.
- `orchid start`:
  1. `loadConfig(cwd)` (issue 5).
  2. Connect Postgres, `ensureSchema()` (issue 3) — auto-create on first start.
  3. Build `EventLog` + registry (issue 4), rebuild `TaskBoard` by replay (issue 7), `installRuntime` (issue 8), construct `TaskService` (issue 9).
  4. Start `PipelineRouter` (issue 10) — boot replay marks abandoned pipelines.
  5. Start HTTP server on `config.port` (issues 11–12).
  6. (Feeders and UI serving hook in here in issues 18 and 20 — leave clearly-marked seams.)
  7. Print the startup summary: server URL, each UI URL (once they exist), then pending tasks with input summary and `→ orchid claude <id>` hint (workflow.md "running" format).
- Graceful shutdown on SIGINT/SIGTERM: abort feeders/actors/SSE clients, close HTTP + pool. Second signal = hard exit.
- Friendly startup failures: Postgres unreachable (mention `docker compose up -d`), config errors passed through from issue 5, port in use.

## Out of scope

Agent/human subcommands (issues 14–15); `orchid feeder` (issue 18); UI serving (issue 20); `orchid create` (issue 22).

## Acceptance criteria

Integration tests spawning the built binary (`node dist/cli/index.js start`) against a fixture project + real Postgres:
- Boots, prints the summary including a pre-seeded pending task, serves `/api/health`.
- First start creates the schema; second start reuses it and re-lists still-pending tasks (fold survives restart).
- SIGINT exits 0 within a bounded time.
- `start` without Postgres running prints the docker-compose hint and exits non-zero.

## Depends on

Issues 5, 9, 10, 11, 12.
