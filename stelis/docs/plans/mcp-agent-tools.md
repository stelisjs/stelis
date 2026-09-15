# MCP agent tools implementation plan

Status: implemented. Protocol target: `2026-07-28`.

## Goal

Expose Stelis task operations as structured agent tools through a `/mcp` endpoint hosted by `stelis start`. An agent can inspect its Run's contract, ask a human, collect answers, and report success or failure. The CLI remains available for scripts and terminal use.

MCP requests carry explicit task IDs. Stelis owns the durable Tasks, Asks, and Outcomes; the MCP adapter owns request parsing, tool descriptions, and response formatting.

## Protocol basis

Implement against the versioned [transport overview](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports) and its [Streamable HTTP binding](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http).

The HTTP endpoint accepts JSON-RPC POSTs and returns JSON or request-scoped SSE. Validate required protocol headers and their correspondence with the body. There is no protocol session ID or legacy GET event stream. Validate browser origins and retain the server's loopback binding.

Each request includes the required version and capability metadata. Persistent application context is referenced by ID, never inferred from a connection. Follow the [base protocol](https://modelcontextprotocol.io/specification/2026-07-28/basic), including its version negotiation and result envelopes.

Use deterministic tool discovery, JSON Schema inputs, and structured results with a text representation. Report tool execution errors separately from protocol errors. Follow the [tool specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools). Keep tool definitions independent of whichever Run a client last inspected.

## Existing implementation to reuse

| File                                               | Responsibility                                                                           |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `stelis/src/server/server.ts`                      | Express host, REST task routes, origin checks, bounded waits, orphaned-outcome reporting |
| `stelis/src/tasks/task-service.ts`                 | `get`, `list`, `promptOf`, `askFor`, `waitForOutcome`, `succeed`, and `fail`             |
| `stelis/src/tasks/errors.ts`                       | Domain errors, including rejected completion data and terminal tasks                     |
| `stelis/src/tasks/task.ts`                         | Task contracts and outcome definitions                                                   |
| `stelis/src/cli/ask.ts`                            | Ask creation followed by resumable waiting                                               |
| `stelis/src/cli/wait.ts`                           | Outcome waiting and handling projection lag after Ask creation                           |
| `stelis/src/tasks/tests/tasks.integration.test.ts` | Existing task lifecycle and REST integration coverage                                    |

Mount the MCP router alongside the REST routes. Pass the existing `TaskService` instance into it. Do not shell out to the CLI or make loopback HTTP requests from MCP handlers.

Keep validation, completion concurrency rules, event lineage, and Ask abandonment in the task service. Reuse the existing completion reporting logic so both adapters return consistent orphaned-outcome information.

Protocol statelessness does not make the Stelis application stateless. Its board, workflow instances, and concurrency guards still have their current lifetimes. This work does not establish support for several Stelis server processes writing concurrently.

## Tool contract

Provide four lifecycle tools and one read-only inspection tool. Every `taskId` identifies a dispatched Run. Require a nonempty ID in each call; never default it from a previous request or an MCP process's environment.

| Tool              | Arguments                | Structured result                                                                          |
| ----------------- | ------------------------ | ------------------------------------------------------------------------------------------ |
| `stelis_get_task` | `{ taskId }`             | Run identity, status, input, prompt, completion contracts, and associated Ask IDs/statuses |
| `stelis_success`  | `{ taskId, data }`       | `{ taskId, status: "succeeded", orphaned }`                                                |
| `stelis_fail`     | `{ taskId, data }`       | `{ taskId, status: "failed", orphaned }`                                                   |
| `stelis_ask`      | `{ taskId, questions }`  | `{ askId }`                                                                                |
| `stelis_wait`     | `{ taskId, timeoutMs? }` | `{ taskId, status: "pending" }` or `{ taskId, status: "succeeded"                          | "failed", data }` |

`data` is a JSON object, required even when empty. `questions` is a nonempty map of nonempty keys to nonempty question strings. Define input and result schemas centrally and reject invalid arguments before invoking an operation.

The fifth tool supplies the contract that a generic `data` object cannot describe. It also lets an agent inspect terminal state after a lost completion response and find an Ask after a lost creation response. Bound its associated-Ask results and provide explicit pagination if needed; do not silently hide recovery information.

Tool descriptions must explain when to call each operation. Calling `stelis_fail` successfully is a successful tool invocation that records a failed Stelis Outcome. Likewise, waiting on a failed Ask returns its Outcome as data. Reserve tool-error responses for operations that could not be performed.

## Completion schema discovery

Add a task-service inspection operation that resolves the same effective schemas used by completion. Share schema selection between inspection and completion to prevent disagreement.

Ordinary task completion validates `{ ...task.input, ...data }` against the mapped Outcome event schema. A workflow Step with a per-run success schema validates `data` alone. Inspection must distinguish those modes and include the existing input when it contributes to validation.

Return the effective schema, outcome event name, and validation mode for each outcome. Include field descriptions where available. Do not simply remove every input key from the schema's required list: defaults, invalid existing values, refinements, and cross-field constraints can make that misleading.

Use the installed Zod version's supported JSON Schema conversion in input mode after verifying its behavior. Cover presets, per-run workflow result schemas, defaults, coercions, and schemas that cannot be represented fully. If conversion loses constraints, return an explicit limitation alongside the usable schema information. Runtime Zod validation remains authoritative. Never advertise an unconstrained schema as an exact conversion.

Keep the five tool definitions stable. Run-specific schema information belongs in `stelis_get_task`, rather than changing `stelis_success` after a client inspects a Run.

## Ask and wait lifecycle

1. `stelis_ask` calls `askFor` and returns the durable Ask ID immediately.
2. The human sees and answers the existing Ask through Stelis's normal task interfaces.
3. The agent calls `stelis_wait` with the Ask ID. Use the existing 25-second wait ceiling; allow shorter bounded waits and validate the timeout argument.
4. A wait timeout becomes `status: "pending"`. This describes the absence of an Outcome, not the Run's task-board status.
5. A later wait returns the stored Outcome. Ask answers remain under `data.answers`.

Connect HTTP disconnects and shutdown to an AbortSignal so temporary waiters are released. Cancelling a wait does not abandon the Ask or fail its parent. Completing the parent retains the existing Ask-abandonment behavior and its documented projection-lag limits.

Handle the window between Ask dispatch and its appearance in the task board. Use a bounded lookup grace period within the overall wait budget, without retaining a connection-local set of recently created Asks. Unknown IDs must eventually return a clear error.

Do not automatically repeat mutating calls after a transport failure. A lost response may follow a committed operation. Recover with `stelis_get_task` and existing Ask IDs before deciding what to do next. JSON-RPC request IDs are not idempotency keys. This release must not promise exactly-once Ask creation; durable deduplication would require a separate domain change.

The agent host must keep the session active or resume it to collect pending answers. Tool descriptions and the worked example must explain that behavior. MCP connectivity alone does not schedule an agent continuation.

## Implementation sequence

### 1. Verify SDK and client compatibility

- Check the official TypeScript SDK's released support for `2026-07-28`, including required metadata, discovery, error mapping, and cancellation.
- Record the tested SDK and agent-client versions. Do not infer compatibility from a package's `latest` tag or from support for an older stateless HTTP mode.
- Build a minimal compatibility fixture that discovers one tool and calls it without a connection-scoped initialization handshake.
- Prefer the official SDK. If no release implements this revision, document the gap and choose a bounded protocol adapter against the published schema or a verified upstream revision. Do not silently implement an older protocol under the requested version.
- Target the new revision first. Add legacy negotiation only if a required agent client needs it, with separate tests and documented supported versions.

Exit criterion: a real client or independent protocol fixture can discover and call a tool using the target wire format.

### 2. Expose task contract inspection

- Add the inspection operation to `TaskService` and share effective-schema resolution with completion.
- Include associated Asks using the existing parent-task query.
- Extract the small completion-reporting operation needed for consistent orphaned reporting across REST and MCP.
- Add service tests for merged-input validation, per-run validation, presets, and conversion limitations.

Exit criterion: inspection accurately explains the data accepted by completion for each supported contract shape.

### 3. Implement and mount the MCP adapter

- Add `stelis/src/mcp/tools.ts` for tool definitions and handlers.
- Add `stelis/src/mcp/server.ts` for transport integration and protocol error handling.
- Add focused supporting modules only where schema conversion or error mapping needs a separate boundary.
- Mount `/mcp` in `server.ts` before fallback routing. Check interaction with existing JSON-body middleware, origin checks, and REST error middleware.
- Advertise only supported capabilities. Implement the base methods required by the revision, even though the application initially uses only tools.
- Preserve loopback hosting. Define and document local access assumptions; validate a supplied Origin before executing any tool. Remote hosting and its authentication setup are outside this first release.

Exit criterion: tool discovery, inspection, success, failure, Ask creation, and bounded waits work through the live endpoint without shell commands.

### 4. Verify lifecycle and recovery

- Exercise a complete Ask/answer/success flow against the existing Postgres integration fixture.
- Verify disconnect cleanup, projection-lag handling, pending results, abandonment, and resuming a wait through a fresh connection.
- Verify invalid completion returns field-level errors and leaves the Run available for correction.
- Race REST and MCP completions to prove both adapters share the service's concurrency guard.
- Test lost-response recovery without automatically creating a second Ask or appending a second Outcome.
- Restart Stelis and read a persisted Ask/Outcome by ID. Preserve the documented limits of workflow instance recovery and per-run schemas.

Exit criterion: transport interruption does not become an unintended domain transition, and both adapters enforce the same task rules.

### 5. Document agent setup and usage

- Add README instructions for connecting a verified client to `/mcp`, including tested versions and the required server lifecycle.
- Add an example task prompt using inspection, Ask/wait, and completion tools. Keep task prompts authored by the task definition; do not silently inject framework prose.
- Explain how a host supplies the Run ID and resumes pending waits.
- Update `stelis/CONTEXT.md` and `stelis/UBIQUITOUS_LANGUAGE.md` so an Agent session may report through CLI or MCP.
- Record the transport decision and compatibility limits in an ADR. Preserve the narrow agent operations established by ADRs 0003 and 0005.

Exit criterion: the documented example completes work and a human Ask using the five tools.

## Validation

Place MCP tests under `stelis/src/mcp/tests/` following the repository's unit/integration split.

Protocol tests must cover required metadata and headers, mismatches, unsupported versions, malformed JSON-RPC, unknown methods/tools, invalid tool arguments, result envelopes, deterministic discovery, and rejected origins. Interleave calls for two Runs on the same connection and continue one Run on a fresh connection to detect accidental session state.

Run `pnpm build`, `pnpm test`, and `pnpm test:integration` with the repository's Postgres fixture running. Reuse existing task/CLI tests for regressions. Also run a smoke test with the recorded client version; tests that only use the server's own SDK are insufficient compatibility evidence.

## Scope boundaries

The first release includes the hosted HTTP endpoint, five tools, contract inspection, bounded waits, recovery instructions, tests, and documentation. It does not add a separate stdio process, generic event emission, arbitrary task dispatch, agent task claiming, MCP-native human elicitation, or the MCP Tasks extension. Humans continue to answer durable Stelis Asks through existing interfaces.

## Completion criteria

- A verified agent client discovers and uses the tools with protocol `2026-07-28`.
- Each call identifies its Run explicitly and works without prior connection context.
- Completion schemas and runtime validation agree within documented conversion limits.
- Human answers survive a disconnected wait and remain retrievable by Ask ID.
- REST, CLI, and MCP use the same task lifecycle operations.
- Required checks pass and the README example has been exercised end to end.
