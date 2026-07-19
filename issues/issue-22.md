# Issue 22 — `orchid create` + the `minimal` template

## Goal

Scaffolding works end-to-end: `orchid create my-project` produces a runnable project with zero external setup.

## Context

plan.md §14 (templates bundled into the package), §2, workflow.md project layout and `orchid create`.

## Scope / Deliverables

- `orchid create <name> [--template=minimal|dev-workflow]` (default `minimal`):
  - Copies the template from the package's bundled `templates/<name>/` into `./<name>/` (refuse to overwrite a non-empty directory), substituting the project name into `package.json`/README.
  - Template `package.json` depends on `event-orchid` at the running CLI's own version.
  - Prints next steps: `cd <name> && pnpm install && docker compose up -d && pnpm orchid start`.
- `templates/` included in the npm package `files` (issue 1 placeholder made real) — create works offline, template version always matches the library.
- **`minimal` template** (plan §14):
  - `events/events.ts` — `Tick` + a couple of small events for the pipeline.
  - `tasks/tasks.ts` — one agent task (generic prompt, e.g. "append a line to NOTES.md describing the tick").
  - `pipelines/` — a two-state pipeline triggered by `Tick` that dispatches the task and finishes on its outcome.
  - `feeders/` — timer feeder emitting `Tick` every N seconds, seen/rate state rebuilt from history (dedup on restart — demonstrates `events.read`).
  - `ui/` — tiny React app folding `Tick`s + task events (one list, one emit button).
  - `config.ts` (the plan §12 shape, `satisfies OrchidConfig`, dashboard entry included), `docker-compose.yml` (postgres only), `tsconfig.json` with `"erasableSyntaxOnly": true` + `"verbatimModuleSyntax": true`, `.gitignore` (with `.changes/`, `.orchid/`), `package.json`, short `README.md`.
  - All template TS must be erasable-syntax (Node 24 runs it directly).
- Template lint in CI-lite form: a repo test that typechecks each template with its own tsconfig.

## Out of scope

`dev-workflow` template (issue 23); npm publish mechanics (issue 24).

## Acceptance criteria

Integration test (the golden smoke test, using the packed package — `pnpm pack` + install into a temp dir):
- `orchid create demo` → directory matches the documented layout; `pnpm install` succeeds.
- With Postgres up, `orchid start` boots the created project: dashboard port and UI port respond, the timer feeder emits `Tick`s, the pipeline spawns and dispatches a pending task visible in `orchid tasks`.
- `orchid create` into an existing non-empty dir refuses with a clear error.
- Template typecheck test passes.

## Depends on

Issues 13, 18, 20, 21.
