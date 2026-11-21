import {
  ConfigError,
  LogInUse,
  PostgresUnreachable,
  start as startStelis,
  UnreadableLog,
  type RunningStelis,
} from "../main/start.js";
import { isQueryHandler, ROLES, type Role } from "../core/runs/definitions/reaction.js";
import { CliError } from "./shared.js";

export interface StartOptions {
  role?: string;
  name?: string;
  port?: string;
}

export async function start(
  cwd = process.cwd(),
  signal?: AbortSignal,
  options: StartOptions = {},
): Promise<RunningStelis> {
  const roles = parseRole(options.role);
  const port = parsePort(options.port);
  if (options.name !== undefined && !roles.includes("machine")) {
    throw new CliError("--name names a machine; it goes with --role machine.");
  }
  let running: RunningStelis | undefined;
  try {
    running = await startStelis(cwd, signal, {
      roles,
      ...(options.name === undefined ? {} : { name: options.name }),
      ...(port === undefined ? {} : { port }),
      onLost: () => {
        console.error(
          "The web process recorded this machine as lost, and failed its commands and runs. Exiting.",
        );
        void (running?.stop() ?? Promise.resolve()).finally(() => process.exit(1));
      },
    });
  } catch (err) {
    throw explained(err);
  }
  printSummary(running);
  return running;
}

function parseRole(role: string | undefined): readonly Role[] {
  if (role === undefined) {
    return ROLES;
  }
  if (!ROLES.includes(role as Role)) {
    throw new CliError(`--role is "web" or "machine", not "${role}".`);
  }
  return [role as Role];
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
  if (err instanceof ConfigError || err instanceof UnreadableLog || err instanceof LogInUse) {
    return new CliError(err.message);
  }
  if (err instanceof PostgresUnreachable) {
    return new CliError(
      `Cannot connect to Postgres at ${redactUrl(err.url)}.\n` +
        `Start it with \`docker compose up -d\`, or point \`db\` in your config elsewhere.`,
    );
  }
  const { code, port } = (err ?? {}) as { code?: string; port?: number };
  if (code === "EADDRINUSE") {
    return new CliError(
      `Port ${port} is already in use. Another \`stelis start\` may be running. ` +
        `Change \`port\` in your config, pass --port, or stop the other process.`,
    );
  }
  return err;
}

function redactUrl(db: string): string {
  try {
    const url = new URL(db);
    if (url.password) {
      url.password = "***";
    }
    return url.toString();
  } catch {
    return db;
  }
}

function printSummary({ port, uis, config, roles, machine }: RunningStelis): void {
  console.log(`stelis server    http://localhost:${port}        (api + sse firehose)`);
  if (roles.length === 1) {
    console.log(`role             ${roles[0]}${machine === undefined ? "" : ` (${machine})`}`);
  }
  for (const ui of uis) {
    console.log(`${ui.appName.padEnd(16)} http://localhost:${ui.port}`);
  }
  const sections: readonly (readonly [string, readonly string[]])[] = [
    ["process managers", roles.includes("web") ? Object.keys(config.processManagers) : []],
    [
      "handlers",
      config.handlers
        .filter((def) => isQueryHandler(def) || roles.includes(def.runsOn ?? "web"))
        .map((def) => def.trigger.name),
    ],
    ["bots", roles.length > 1 ? config.bots.map((bot) => bot.name) : []],
    [
      "bot templates",
      roles.length > 1 ? config.dynamicBotTemplates.map((template) => template.name) : [],
    ],
  ];
  for (const [label, values] of sections) {
    if (values.length > 0) {
      console.log(`${label.padEnd(16)} ${values.join(", ")}`);
    }
  }
}
