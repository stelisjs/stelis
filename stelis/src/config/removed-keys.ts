// Keys a project may still declare from an older Stelis: refused by name with
// what replaces them, rather than silently dropped by the schema.
export const REMOVED_CONFIG_KEYS: Record<string, string> = {
  crons: "Use `workflows` with `trigger: cron(expression)` and a handler.",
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
