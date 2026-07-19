# Orchid — implementation issues

Ordered breakdown of plan.md §17 into small, isolated, individually-testable issues.
Do them in numeric order; each issue lists its exact dependencies (some later issues
only depend on a subset, so limited parallelism is possible).

| # | Issue | Plan phase |
|---|---|---|
| 1 | Repo bootstrap & tooling | — |
| 2 | `event()` API, envelope types, registry | 1. Core |
| 3 | Postgres event store | 1. Core |
| 4 | Event log: stamping, live bus, replay-then-live | 1. Core |
| 5 | `OrchidConfig` type + loader | 1. Core |
| 6 | `task()` definitions and presets | 2. Tasks |
| 7 | System task events + lifecycle fold | 2. Tasks |
| 8 | Ambient dispatch scope + task dispatch | 2. Tasks |
| 9 | Task service: claim, ask/answer, success/fail | 2. Tasks |
| 10 | Pipelines: `definePipeline`, spawning, routing | 3. Pipelines |
| 11 | HTTP server core: emit + SSE firehose | 4. HTTP + CLI |
| 12 | Task HTTP endpoints (atomic claim, long-poll) | 4. HTTP + CLI |
| 13 | CLI foundation + `orchid start` | 4. HTTP + CLI |
| 14 | CLI: `tasks`/`claim`/`answer` + git inference | 4. HTTP + CLI |
| 15 | CLI: `ask`/`wait`/`success`/`fail` + `orchid claude` | 4. HTTP + CLI |
| 16 | Code checkpoints: server side | 4. HTTP + CLI |
| 17 | Code checkpoints: CLI side | 4. HTTP + CLI |
| 18 | Feeders: define, hosting, standalone runner | 5. Feeders |
| 19 | React client (`useProjection`, `useOrchid`) | 6. Client + dashboard |
| 20 | In-process UI serving (Vite middleware) | 6. Client + dashboard |
| 21 | Dashboard | 6. Client + dashboard |
| 22 | `orchid create` + `minimal` template | 7. Create + templates |
| 23 | `dev-workflow` template | 7. Create + templates |
| 24 | Integration suite, docs, publish readiness | 8. Polish |

## Conventions (agreed 2026-07-16)

- Deps pinned: `node:http` + small internal router (no HTTP framework), `commander` for the CLI;
  zod v4, xstate v5, pg, Vite, vitest per plan.md §3.
- Every issue includes its own tests (unit and/or integration) as acceptance criteria;
  issue 24 adds the cross-cutting end-to-end suite.
- Integration tests use the docker-compose Postgres from issue 1.

## Design decisions made while writing these issues (flagged for review)

1. **Preset vs dispatch disambiguation** (issue 6): calling a `TaskDef` with any reserved key
   (`onSuccess`/`onAsk`/`onFail`/`prompt`/`context`) creates a preset; anything else dispatches.
   Input schemas may not declare reserved keys (enforced at `task()` time) — so in dev-workflow,
   `prompt`/`context` live on the task definition, not in the input schema (deviates slightly
   from the workflow.md sketch).
2. **Pipeline machine state is served via `GET /api/pipelines`** (issues 10–11), not events —
   actor state is in-memory and not in the log; the dashboard fetches snapshots for that view.
3. **Task ids** are `t-<n>`, sequential, derived from the fold (deterministic on replay).
4. **Generic emit rejects `orchid.*` types** (issue 11) — lifecycle transitions only happen via
   task endpoints; dashboard answers go through `POST /api/tasks/:id/answer`, not emit.
5. **`baseSha` stash for checkpoints** lives in `.orchid/checkpoint-<task-id>.json` in the user
   repo, recoverable from the claim-phase event if lost (issue 17).
6. **Diagnostic event `orchid.TaskCompletionRejected`** added for failed outcome validation
   (plan §7 step 2's "diagnostic event on the bus", issue 9).
