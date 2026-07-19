# Issue 21 — Dashboard (`event-orchid/dashboard`)

## Goal

The package-shipped dashboard: task board, pipeline instances, feeder health, live event log — built only on the public primitives (dogfooding `useProjection`/`emit` + the snapshot APIs).

## Context

plan.md §11 (dashboard = a UI like any other), §6 (abandoned pipelines / orphaned outcomes flagged on the dashboard), workflow.md "ui".

## Scope / Deliverables

- React app shipped **as source** in the package under the `event-orchid/dashboard` export (a Vite root: `index.html` + `src/`), served via issue 20's path from a `{ port, entrypoint: "event-orchid/dashboard" }` config entry. React etc. declared as `event-orchid` dependencies. No publish-time build step.
- Views (routes or panels):
  - **Task board** — folded from `orchid.Task*` events via `useProjection` (reuse/port the issue-7 fold as a shared reducer usable in the browser): columns per status; each pending task shows input, the copyable generated prompt, and the copyable `orchid claude <id>` command; each `awaiting_human` task shows the question + context and an **answer box** (submits via the answer endpoint); terminal tasks show outcome data. Orphaned outcomes flagged prominently with "re-trigger needed".
  - **Pipelines** — from `GET /api/pipelines` (poll or refetch on relevant SSE events): instance list with name, current machine state value, status incl. `abandoned`, link to correlated events.
  - **Feeders** — from `GET /api/feeders`: status, crash count, last error.
  - **Event log** — live tail from `useProjection`: type, origin, time, payload preview; expanding an event shows the envelope and its **lineage** (walk `causationId` chain, group by `correlationId`).
  - Code-checkpoint diffs: for tasks with `orchid.CodeCheckpointed` events, fetch before/after from `/changes/...` and render a simple side-by-side/unified diff client-side (a small diff lib is acceptable as a package dep).
- Answering: the answer box POSTs `/api/tasks/:id/answer` (the generic emit endpoint rejects `orchid.*` types by design — issue 11 — so answers go through the task endpoint; expose a tiny fetch helper next to `useOrchid` if needed).
- Styling: minimal, no heavy UI framework; keep the dep tree small.

## Out of scope

Auth; SSR; production build; the template `ui/issues` app (issue 23).

## Acceptance criteria

- Config entry `event-orchid/dashboard` serves the dashboard through the unchanged issue-20 path (no dashboard-specific branches in serving code — assert by review).
- Browser-level integration test (playwright or equivalent) against a seeded server: a pending task appears with its claude command; asking via HTTP makes the question + answer box appear; submitting the box unblocks a waiting `orchid ask`; the completed task moves to done and the outcome event appears in the log view with correct lineage.
- An abandoned pipeline (restart scenario seeded via log fixtures) shows as abandoned; its late outcome shows the orphaned flag.
- Deleting the dashboard entry from a fixture config boots orchid with no dashboard and no errors.

## Depends on

Issues 12, 19, 20 (16 for the diff view).
