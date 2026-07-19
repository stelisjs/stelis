# Issue 6 — `task()` definitions and presets

## Goal

The task contract: input schema + outcome events, with preset specialization by partial application.

## Context

plan.md §7 (a task is an external work item — a contract, not a handler), workflow.md "tasks".

## Scope / Deliverables

- `task({ input, onSuccess, onAsk, onFail, prompt?, context? })` returning a callable `TaskDef`.
- **Preset creation**: calling a `TaskDef` with an object containing any of the reserved keys `onSuccess` / `onAsk` / `onFail` / `prompt` / `context` returns a NEW `TaskDef` with those fields overridden (same input schema). Presets are themselves callable (presets of presets work).
- **Dispatch**: calling a `TaskDef` with anything else is a dispatch (wired up in issue 8 — here it should invoke an injectable `dispatch` hook so issue 8 can plug in; until then throw "no orchid runtime").
  - **Disambiguation rule (document it prominently in TSDoc)**: an argument object containing at least one reserved key (`onSuccess`, `onAsk`, `onFail`, `prompt`, `context`) is a preset specialization; otherwise it is a dispatch input. Consequence: task input schemas must not declare fields with those reserved names at the top level — `task()` throws at definition time if `input` contains a reserved key, so the ambiguity can never occur at call time. (In the dev-workflow template, `prompt`/`context` therefore live on the TaskDef, not in the input schema — adjust the sketch accordingly.)
- Type-level: dispatch argument is `z.infer<input>`; preset argument type only admits the reserved keys.
- `TaskDef` carries everything later issues need: input schema, resolved `prompt`/`context`, outcome event defs.

## Out of scope

Actual dispatch/append (issue 8); lifecycle fold (issue 7); server logic (issue 9).

## Acceptance criteria

Unit tests:
- Preset overrides `prompt` and `onSuccess` while keeping the base input schema; preset-of-preset composes.
- Calling a preset with a dispatch input invokes the injected dispatch hook with the fully-resolved definition + validated input; invalid input throws the zod error.
- `task()` with an input schema declaring a reserved key (e.g. `prompt`) throws at definition time.
- Calling with no runtime installed throws a clear "no orchid runtime" error.
- Type tests: dispatch input inference; preset argument shape.

## Depends on

Issue 2.
