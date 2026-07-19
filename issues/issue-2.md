# Issue 2 — `event()` API, envelope types, registry

## Goal

The core event vocabulary: users define name + payload, the framework owns the envelope.

## Context

plan.md §5 (event API), §4 (metadata envelope), workflow.md "events". Events are the contract everything else validates against.

## Scope / Deliverables

- `event(name, zodSchema)` helper returning an `EventDef`:
  - `.name`, `.schema`
  - `.create(payload)` — validates payload against the schema (throws zod error on mismatch), returns a *pending event* `{ type, payload }`. Envelope fields are NOT set here — they are stamped at append time (issue 4).
  - `.is(e)` — type guard narrowing an enveloped event to this definition's payload type.
- Full TypeScript inference: `z.infer` of the schema flows through `create`/`is`.
- Envelope type (framework-owned):
  `{ id, type, payload, causationId, correlationId, pipelineId?, taskId?, source, timestamp, position }`.
- Reserved namespace guard: `event()` throws if `name` starts with `orchid.` — that namespace belongs to system lifecycle events (issue 7). Provide an internal `systemEvent()` (not exported publicly) that bypasses the guard.
- Registry: type + helper to build a `Map<string, EventDef>` from a record of event defs (the `events` module users pass in config), rejecting duplicate names.

## Out of scope

Envelope stamping / append (issue 4); system event definitions (issue 7); schema versioning (out of scope for v0 entirely).

## Acceptance criteria

Unit tests (no I/O):
- `create` returns typed payloads and throws on invalid payloads with the zod error.
- `is` narrows correctly against enveloped events of other types.
- `event("orchid.Anything", …)` throws; `systemEvent` does not.
- Registry construction rejects duplicate event names.
- Type-level test (e.g. `expectTypeOf`) that payload types infer through `create`.

## Depends on

Issue 1.
