# Agents use MCP; scripts keep the CLI

Agent documentation and generated prompts describe MCP exclusively. Agents receive
their Run ID and use the hosted tools for inspection, completion, and
bot operations. They do not need a Stelis binary on their PATH.

The CLI remains available to scripts and human operators. In particular, `success`
and `fail` let a shell script report structured data for a workflow step with a
result schema, or complete a dispatched task. Work still requires no agent: cron
scripts and workflow steps without result schemas complete through exit codes.
The existing `say` and `run` commands also remain available to scripted bots.

Bots collect human input in chat before starting workers. The Ask task, its outcomes,
`stelis_ask`, the Ask HTTP route, `stelis answer`, and the dashboard Questions tab are
removed. There is no child-question lifecycle or pagination in task inspection.

The standalone `stelis_wait` MCP tool is also removed. Its schemas, workflow adapter,
and projection-lag retry loop are no longer needed. Task and workflow outcome waits
remain available to HTTP clients and internal workflow execution.

Chat tool descriptions explain bounded MCP waits. After a pending `stelis_say` wait, the next
call omits `content` so it does not repeat the message. Workflow tools return an ID;
project status tools or the dashboard expose their outcomes.

This updates the agent interface choices in ADR 0003 and ADR 0007.
ADR 0011's stateless adapter and shared domain services remain; the endpoint now
exposes six tools, including the three bot tools.
