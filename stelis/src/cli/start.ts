import {
  ConfigError,
  PostgresUnreachable,
  start as startStelis,
  type RunningStelis,
} from "../main/start.js";
import { CliError } from "./shared.js";

export async function start(cwd = process.cwd(), signal?: AbortSignal): Promise<RunningStelis> {
  let running: RunningStelis;
  try {
    running = await startStelis(cwd, signal);
  } catch (err) {
    throw explained(err);
  }
  printSummary(running);
  return running;
}

function explained(err: unknown): unknown {
  if (err instanceof ConfigError) {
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
        `Change \`port\` in your config or stop the other process.`,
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

function printSummary({ port, uis, config }: RunningStelis): void {
  console.log(`stelis server    http://localhost:${port}        (api + sse firehose)`);
  for (const ui of uis) {
    console.log(`${ui.appName.padEnd(16)} http://localhost:${ui.port}`);
  }
  const sections: readonly (readonly [string, readonly string[]])[] = [
    ["process managers", Object.keys(config.processManagers)],
    ["handlers", config.handlers.map((def) => def.trigger.name)],
    ["bots", config.bots.map((bot) => bot.name)],
    ["bot templates", config.dynamicBotTemplates.map((template) => template.name)],
  ];
  for (const [label, values] of sections) {
    if (values.length > 0) {
      console.log(`${label.padEnd(16)} ${values.join(", ")}`);
    }
  }
}
