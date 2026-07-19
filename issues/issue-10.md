# Issue 10 — Pipelines: `definePipeline`, trigger spawning, pipelineId routing

## Goal

xstate v5 machines become event-driven pipelines: one actor per trigger event, outcome events routed back by `pipelineId`, dispatches inside actions correlated automatically.

## Context

plan.md §9, §6 (restart semantics: in-flight pipelines die on restart, flagged; orphaned outcomes), workflow.md "pipelines".

## Scope / Deliverables

- `definePipeline({ name, trigger, input, machine })` → `PipelineDef` (tighten the issue-5 placeholder type).
- `PipelineRouter` subscribed to the live bus:
  - On an event matching a pipeline's `trigger` def: generate a fresh `pipelineId` (`p-<n>` or uuid), compute `input(triggerEvent)`, spawn an xstate actor (`createActor(machine, { input })`), start it.
  - On any event whose envelope `pipelineId` matches a live actor: forward as an xstate event `{ type: event.type, ...payload }` (type = event name, payload spread in).
  - **Ambient scope**: actor `.start()`, each `.send()`, and therefore every entry/exit action run inside `runInScope({ pipelineId, causationId: <delivered event id>, correlationId, source: "pipeline:<name>" })` (issue 8) — task dispatches and event emits from actions are stamped without user code threading anything.
  - Actor reaching a final state: dispose, keep a terminal record (state value, ended-at position) for the dashboard.
  - Actor errors: catch, mark instance `failed`, never crash the process.
- **Instance registry & snapshots**: in-memory map `pipelineId → { name, status: running|done|failed|abandoned, stateValue, context, startedAtPosition, triggerEventId }`, exposed as `router.snapshot()` for the HTTP layer (issue 11) and dashboard.
- **Restart semantics**:
  - At boot, replay the log: every `pipelineId` observed in history that is not (and cannot be) live is recorded as `abandoned` in the instance registry — in-flight pipelines die on restart, flagged, not resumed.
  - **Orphaned outcomes**: a live event carrying a `pipelineId` with no live actor (post-restart completion from a surviving agent session) is recorded on that abandoned instance as an orphaned outcome — the event still landed; a human re-triggers. Surfaced via `snapshot()`.

## Out of scope

HTTP exposure of snapshots (issue 11); dashboard rendering (issue 21); pipeline restart *recovery* (explicitly out of scope for v0).

## Acceptance criteria

Unit tests with in-memory log/bus and a small 3-state machine (the `finishBranch` shape):
- Trigger event spawns an actor with mapped input; a second trigger spawns an independent second instance.
- Entry-action task dispatch produces `TaskDispatched` stamped with the actor's pipelineId; completing that task (issue 9 service) routes the outcome event back into the same actor and advances its state; the other instance is unaffected.
- Final state → instance recorded `done`; action throwing → `failed`, process alive.
- Boot replay over a log containing a non-terminal pipeline marks it `abandoned`; a subsequent outcome event for it is recorded as orphaned.

## Depends on

Issues 4, 8, 9.
