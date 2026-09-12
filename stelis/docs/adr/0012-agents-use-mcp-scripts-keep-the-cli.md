# Agents use MCP; scripts keep the CLI

Agent documentation and generated prompts describe MCP exclusively. Agents receive
their Run ID and use the hosted tools for inspection, completion, Asks, waits, and
bot operations. They do not need a Stelis binary on their PATH.

The CLI remains available to scripts and human operators. In particular, `success`
and `fail` let a shell script report structured data for a workflow step with a
result schema, or complete a dispatched task. Work still requires no agent: cron
scripts and workflow steps without result schemas complete through exit codes.
The existing `say` and `run` commands also remain available to scripted bots.

Remove the standalone `ask` and `wait` commands without a deprecation layer. Agents
create Asks with `stelis_ask`, save the returned ID, and repeat `stelis_wait` while
pending. Humans answer through the dashboard or `stelis answer`. Scripts can read
outcomes through the HTTP API. The `say --wait` option remains part of scripted
chat handling.

Bot prompts explain bounded MCP waits. After a pending `stelis_say` wait, the next
call omits `content` so it does not repeat the message. A workflow wait passes the
returned workflow ID as `taskId`, without starting the tool again.

This updates the agent interface choices in ADR 0003, ADR 0005, and ADR 0007.
ADR 0011's stateless adapter and shared domain services remain; the endpoint now
exposes eight tools, including the three bot tools.
