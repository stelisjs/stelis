import {
  ApiClientError,
  ConfigError,
  GroupInUse,
  LogInUse,
  PostgresUnreachable,
  start as startStelis,
  UnreadableLog,
  type LogLocation,
  type RunningStelis,
} from "../platforms/node/start.js";
import { describeLog, redactUrl } from "../platforms/node/stores.js";
import { CliError } from "./shared.js";

export interface StartOptions {
  api?: boolean;
  name?: string;
  port?: string;
}

export async function start(
  cwd = process.cwd(),
  signal?: AbortSignal,
  options: StartOptions = {},
  groups: readonly string[] = [],
): Promise<RunningStelis> {
  const port = parsePort(options.port);
  const everything = groups.length === 0 && options.api !== true;
  if (options.name !== undefined && everything) {
    throw new CliError(
      "--name names this process among those that run a group; it goes with a group name or --api.",
    );
  }
  let running: RunningStelis | undefined;
  try {
    running = await startStelis(cwd, signal, {
      ...(everything ? {} : { groups, api: options.api === true }),
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(port === undefined ? {} : { port }),
      onLost: () => {
        console.error(
          "The API lost this machine, so its commands and runs fail. Exiting.",
        );
        void (running?.stop() ?? Promise.resolve()).finally(() =>
          process.exit(1),
        );
      },
    });
  } catch (err) {
    throw explained(err);
  }
  printSummary(running);
  return running;
}

function parsePort(port: string | undefined): number | undefined {
  if (port === undefined) {
    return undefined;
  }
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new CliError(`--port is a port number, not "${port}".`);
  }
  return parsed;
}

export function explained(err: unknown): unknown {
  if (
    err instanceof ConfigError ||
    err instanceof UnreadableLog ||
    err instanceof LogInUse ||
    err instanceof GroupInUse ||
    err instanceof ApiClientError
  ) {
    return new CliError(err.message);
  }
  if (err instanceof PostgresUnreachable) {
    return new CliError(
      `Cannot connect to Postgres at ${redactUrl(err.url)}.\n` +
        `Start it, or drop \`db\` from \`api: local(...)\` to keep the log in a SQLite file in the project.`,
    );
  }
  const { code, port } = (err ?? {}) as { code?: string; port?: number };
  if (code === "EADDRINUSE") {
    return new CliError(
      `Port ${port} is already in use. Another \`stelis start\` may be running. ` +
        `Change \`port\` in \`api: local(...)\`, pass --port, or stop the other process.`,
    );
  }
  return err;
}

function describeLocation(log: LogLocation): string {
  return log.kind === "central"
    ? `${log.api.url} (app ${log.api.app})`
    : describeLog(log);
}

function printSummary({
  port,
  log,
  uis,
  config,
  api,
  groups,
  split,
  hostsBots,
  machine,
}: RunningStelis): void {
  console.log(
    `stelis server    http://localhost:${port}        (api + live stream)`,
  );
  console.log(`${"event log".padEnd(16)} ${describeLocation(log)}`);
  if (split) {
    const runs = [...(api ? ["api"] : []), ...groups].join(", ");
    console.log(
      `${"process".padEnd(16)} ${runs}${machine === undefined ? "" : ` (${machine})`}`,
    );
  }
  for (const ui of uis) {
    console.log(`${ui.appName.padEnd(16)} http://localhost:${ui.port}`);
  }
  const members = Object.values(config.groups);
  const groupedHandlers = new Set(members.flatMap((member) => member.handlers));
  const groupedManagers = new Set(
    members.flatMap((member) => Object.keys(member.processManagers)),
  );
  const sections: readonly (readonly [string, string, readonly string[]])[] = [
    [
      "process managers",
      "",
      api
        ? Object.keys(config.processManagers).filter(
            (name) => !groupedManagers.has(name),
          )
        : [],
    ],
    [
      "handlers",
      "",
      api
        ? config.handlers
            .filter((def) => !groupedHandlers.has(def))
            .map((def) => def.trigger.name)
        : [],
    ],
    ...groups.flatMap((group) => {
      const { handlers, processManagers } = config.groups[group]!;
      return [
        [group, "process managers ", Object.keys(processManagers)],
        [group, "handlers ", handlers.map((def) => def.trigger.name)],
      ] as const;
    }),
    ["bots", "", hostsBots ? config.bots.map((bot) => bot.name) : []],
    [
      "bot templates",
      "",
      hostsBots
        ? config.dynamicBotTemplates.map((template) => template.name)
        : [],
    ],
  ];
  let previous: string | undefined;
  for (const [label, kind, values] of sections) {
    if (values.length > 0) {
      const shown = label === previous ? "" : label;
      previous = label;
      console.log(`${shown.padEnd(16)} ${kind}${values.join(", ")}`);
    }
  }
}
