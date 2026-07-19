# Issue 5 — `OrchidConfig` type and config loader

## Goal

The typed config contract and the loader that `orchid start` (and tests) use to read a user project's `config.ts`.

## Context

plan.md §12 (config: plain object, `satisfies`), §3 (native TS type stripping, Node ≥ 24 — no tsx/loaders).

## Scope / Deliverables

- `OrchidConfig` type exported from `event-orchid`:
  ```ts
  {
    port: number;
    db: string;
    events: Record<string, EventDef>;
    tasks: Record<string, TaskDef>;      // TaskDef arrives in issue 6 — use a placeholder type until then, tightened in issue 6
    pipelines: PipelineDef[];            // placeholder until issue 10
    feeders: FeederDef[];                // placeholder until issue 18
    ui: { port: number; entrypoint: string }[];
  }
  ```
  All arrays optional/defaulted to `[]` except `events`; `port` defaults documented.
- `loadConfig(dir)` — resolves `config.ts` in the project directory and `await import()`s it (Node's native type stripping executes it; document the Node ≥ 24 requirement in the error message when import fails on older Node).
- Post-load validation with actionable errors:
  - `default` export present and object-shaped.
  - Event registry builds (duplicate names rejected — reuses issue 2 helper).
  - UI ports don't collide with each other or `config.port`.
  - Task registry keys become the task **type names** (plan §13: `--type` filters by the task's key in `tasks`) — expose `taskTypeOf(def)` lookup built here.

## Out of scope

Actually starting anything (issue 13); template config files (issues 22–23).

## Acceptance criteria

Unit tests using fixture projects under `test/fixtures/`:
- A valid `config.ts` (real TS with types, erasable-syntax only) loads and validates on Node 24.
- Missing default export, duplicate event names, and colliding UI ports each produce a distinct, readable error.
- Task key → type-name mapping is exposed and correct.

## Depends on

Issue 2 (registry); issues 6/10/18 later tighten placeholder types without changing the loader.
