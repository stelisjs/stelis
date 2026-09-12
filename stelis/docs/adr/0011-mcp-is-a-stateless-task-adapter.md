# MCP is a stateless Task adapter

> Agent interface guidance is updated by [ADR 0012](./0012-agents-use-mcp-scripts-keep-the-cli.md).
> Agents use MCP; scripts and humans retain the CLI without standalone `ask` or `wait`.

Stelis exposes five Agent operations at `/mcp`: inspect a Run, report success,
report failure, create an Ask, and wait for an Outcome. The adapter calls the same
`TaskService` instance as the REST routes. It does not shell out to the CLI or call
Stelis over loopback HTTP.

The endpoint implements MCP `2026-07-28` with `@modelcontextprotocol/server@2.0.0`
and `@modelcontextprotocol/node@2.0.0`. Compatibility is tested with
`@modelcontextprotocol/client@2.0.0` using pinned modern negotiation. Older MCP
revisions are rejected. There is no protocol session ID or GET event stream.

Every tool call names a Run ID. Connections hold no current Run, last Ask, or
initialization state. This keeps two interleaved Runs independent and lets a new
connection wait for an Ask created by an earlier connection. Stelis remains stateful:
the Log, Task board, Workflow instances, and completion concurrency guard keep their
existing lifetimes.

`stelis_get_task` returns both completion contracts. Ordinary completion reports are
merged with the Run input before validation. A Workflow Step success schema validates
reported data alone. Both inspection and completion resolve the same schema in
`TaskService`. Zod converts that schema to JSON Schema in input mode. The response marks
coercion, catch fallbacks, preprocessing, custom refinements, and unrepresentable Zod
types as limitations. Runtime Zod validation remains authoritative.

An Ask ID and every Outcome are durable domain data. An HTTP wait is temporary. A
disconnect or server shutdown cancels the waiter without abandoning the Ask or changing
its parent. The Agent host must keep the session active or resume it to continue waiting.

Mutating calls are not retried by Stelis. A response can be lost after its operation
commits, and JSON-RPC request IDs are not idempotency keys. Recovery starts with
`stelis_get_task`, which returns terminal state and paged associated Ask IDs. Durable
deduplication of Ask creation would require a separate domain decision.

The endpoint remains bound to the loopback Stelis server and accepts browser Origins
only from loopback hosts. Remote hosting and authentication are outside this decision.
This preserves the narrow Agent operations established by ADR 0003 and ADR 0005. MCP
does not add event emission, arbitrary Task dispatch, claiming, native elicitation, or
the MCP Tasks extension.
