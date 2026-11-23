export const REMOVED_CONFIG_KEYS: Record<string, string> = {
  db: 'Set the database in `api`: `api: local({ db, port })`, with `local` from "stelisjs".',
  port: 'Set the port in `api`: `api: local({ db, port })`, with `local` from "stelisjs".',
  crons:
    "Use `processManagers` with `trigger: cron(expression)` and a handler that sends a command.",
  emitFromUi:
    "A UI never appends events. It sends commands with `sendCommand()` or `POST /api/commands`, " +
    "and each command's handler emits.",
  pipelines:
    "Pipelines are removed. Use `handlers` for a command's steps as plain code, and " +
    "`processManagers` to send the next command when an event is appended.",
  sessionConfig:
    "`sessionConfig` is removed. Start the session from a handler instead by sending " +
    "`stelis.RunAgentSession`.",
  workflows:
    "Workflows are split in two. Move a workflow triggered by a command into `handlers` " +
    "with `defineHandler`, which takes the same body and `concurrency`. Move one " +
    "triggered by events or a cron into `processManagers` with `defineProcessManager`, " +
    "and have it send a command whose handler appends the events.",
  triggerTemplates:
    "Use `processManagers`: react to the event with `defineProcessManager` and send the " +
    "command from its handler. Read settings a user saves through `userSettings` with `getState`.",
  roleOf:
    "Answer the `stelis.ReadUserRole` query instead: list `defineHandler({ trigger: ReadUserRole, ... })` " +
    "in `handlers`, returning `{ role }` from the request's `url` and `headers`.",
  tasks:
    "Tasks are removed. Run the work from a handler by sending `stelis.ExecuteCliCommand`, " +
    "which answers with the process's exit code and output.",
};

export const REMOVED_API_KINDS: Record<string, string> = {
  central:
    "Use `api: local(...)`. A machine joins an API, on a laptop or on Cloudflare, " +
    "at STELIS_API_URL with STELIS_TOKEN: `STELIS_API_URL=<the API's URL> STELIS_TOKEN=… stelis start <group>`.",
};
