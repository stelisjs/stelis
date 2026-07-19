# Issue 23 — `dev-workflow` template

## Goal

The product story as a template: GitHub issue → agent implements branch → rebase/lint/test pipeline → ready for review.

## Context

plan.md §14, workflow.md (the whole dev-workflow narrative: events, tasks, `finishBranch`, `githubWatcher`, issues UI, worker-loop example).

## Scope / Deliverables

`templates/dev-workflow/` with the workflow.md sketches made real:

- `events/events.ts` — `IssueReady`, `BranchImplemented`, `BranchRebased` (optional `summary`), `LintPassed/LintFailed`, `TestsPassed/TestsFailed`, `HumanDecisionRequested`, `HumanRespondedToAgent`, `ReadyForReview`, `PipelineFailed`, `AgentSessionStopped`, `AgentSessionFailed`.
- `tasks/tasks.ts` — `startAgentSession` base task (input: `owner`, `repo`, `branch?`; `prompt`/`context` set via the task definition per issue 6's reserved-key rule, **not** input-schema fields) with `onSuccess: AgentSessionStopped`, `onAsk: HumanDecisionRequested`, `onFail: AgentSessionFailed`; presets `implementBranch`, `rebase`, `lint`, `test` overriding `prompt` + outcome events (workflow.md "tasks" sketch). All presets registered in `config.tasks` under their own keys.
- `pipelines/finishBranch.ts` — the exact machine from the sketch: `rebasing → linting → testing → done|failed`, entry actions dispatching the presets, `done` emits `ReadyForReview`, `failed` emits `PipelineFailed` (emission via an ambient-scoped emit helper — confirm the public API for emitting from pipeline actions exists; if not, add `emit` alongside dispatch in the ambient runtime as part of this issue).
- `feeders/githubWatcher.ts` — polls issues labeled `orchid` (via `gh` CLI if available, else `GITHUB_TOKEN` + fetch; `GITHUB_REPO=owner/repo` env), seen-set rebuilt from its own past `IssueReady` events, emits `IssueReady`, 30s interval, abort-signal aware.
- Wiring choice to make explicit in the template: `BranchImplemented` (the `finishBranch` trigger) is emitted by the `implementBranch` preset's `onSuccess` — a human dispatches `implementBranch` from the issues UI (button per `IssueReady` issue) or a small starter pipeline triggered by `IssueReady`; pick the simplest wiring consistent with the sketch and document it in the README.
- `ui/issues/` — React app (workflow.md "ui" sketch): issue board from `IssueReady`, open questions from `orchid.TaskAskPending`, answer via the answer endpoint, checkpoint diff links.
- `config.ts` with dashboard + issues UI entries, `docker-compose.yml`, `tsconfig.json` (erasable-syntax flags), `.gitignore` (`.changes/`, `.orchid/`), `README.md` with:
  - the golden path: label issue → `IssueReady` → dispatch → `orchid claude t-…` → answer asks on the dashboard → `ReadyForReview`;
  - the **worker-loop pattern** (plan §8): the documented `/loop 1m` claude session example, verbatim-adapted from workflow.md.

## Out of scope

New framework machinery (except the pipeline-action `emit` helper if missing); auto-spawn.

## Acceptance criteria

- Template typechecks under its own tsconfig (extends issue 22's template test).
- Integration test with a **fake GitHub layer** (feeder's fetch injected or `gh` stubbed on PATH): labeled issue → `IssueReady` → dispatch `implementBranch` → `orchid success` with branch data → `finishBranch` spawns → rebase/lint/test tasks dispatched in sequence as each is completed via the CLI → `ReadyForReview` in the log. Failure branch: `LintFailed` → `PipelineFailed`.
- An `orchid ask` during the rebase task shows up in the issues UI fold (event-level assertion acceptable) and the answer round-trips.
- README golden path reviewed against actual behavior (each command in it actually works in the test env).

## Depends on

Issues 15, 18, 21, 22.
