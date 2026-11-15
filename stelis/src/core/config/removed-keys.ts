export const REMOVED_CONFIG_KEYS: Record<string, string> = {
  crons:
    "Use `processManagers` with `trigger: cron(expression)` and a handler that sends a command.",
  emitFromUi:
    "A UI never appends events. It sends commands with `sendCommand()` or `POST /api/commands`, " +
    "and each command's handler emits.",
  pipelines:
    "Pipelines are removed. Use `handlers` for a command's steps as plain code, and " +
    "`processManagers` to send the next command when an event is appended.",
  sessionConfig:
    "`sessionConfig` is removed. Give the work its own handler step instead: an " +
    "`execute` whose `command` runs it.",
  workflows:
    "Workflows are split in two. Move a workflow triggered by a command into `handlers` " +
    "with `defineHandler`, which takes the same body, `execute` and `concurrency`. Move one " +
    "triggered by events or a cron into `processManagers` with `defineProcessManager`, " +
    "and have it send a command whose handler appends the events.",
  triggerTemplates:
    "Use `processManagers`: react to the event with `defineProcessManager` and send the " +
    "command from its handler. Read settings a user saves through `userSettings` with `getState`.",
  tasks:
    "Tasks are removed. Run the work as a handler step: `execute` with a `result` " +
    "schema, which the process reports through `stelis success`.",
};
