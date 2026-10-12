export const REMOVED_CONFIG_KEYS: Record<string, string> = {
  crons: "Use `workflows` with `trigger: cron(expression)` and a handler.",
  emitFromUi:
    "A UI never appends events. It sends commands with `send()` or `POST /api/commands`, " +
    "and each command's handler emits.",
  pipelines:
    "Pipelines are removed. Use `workflows` for steps as plain code, or `handlers` " +
    "for a command with no instance.",
  sessionConfig:
    "`sessionConfig` is removed. Give the work its own workflow step instead: an " +
    "`execute` whose `command` runs it.",
  tasks:
    "Tasks are removed. Run the work as a workflow step: `execute` with a `result` " +
    "schema, which the process reports through `stelis success`.",
};
