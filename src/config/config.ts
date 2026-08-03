// Loading a project's `config.ts`: what a project declares to Orchid, and the
// validation and defaulting that turns it into the registries the runtime uses.

import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { buildEventRegistry, type EventDef, type EventRegistry } from "../event-store/event.js";
import { isFeederDef, type FeederDef } from "../feeders/feeder.js";
import type { PipelineDef } from "../pipelines/pipeline.js";
import { isReservedTaskType, RESERVED_TASK_PREFIX, type TaskDef } from "../tasks/task.js";
import type { LaunchEntry } from "../launch/launch-host.js";
import { shellQuote } from "../pty/shell-quote.js";
import type { SessionConfig, SessionTask } from "../sessions/session-host.js";
import type { UiEntry } from "../ui/ui-host.js";

// The port `orchid start` serves the API on when a project omits `port`.
export const DEFAULT_PORT = 1234;

// The contract a project's config default-exports. Only `events` and `db` are
// required; `loadConfig` defaults the rest.
export interface OrchidConfig {
  // Defaults to `DEFAULT_PORT`.
  port?: number;
  db: string;
  events: Record<string, EventDef>;
  tasks?: Record<string, TaskDef>;
  pipelines?: PipelineDef[];
  feeders?: FeederDef[];
  // The commands `orchid start` launches, supervises and streams to the
  // dashboard — a claiming agent loop, a watcher, a one-shot migration.
  launch?: LaunchEntry[];
  // Which task types get a task session when they are dispatched, and where each
  // one runs.
  sessionConfig?: SessionConfig[];
  // The UIs `orchid start` serves, each on its own port. The dashboard is one of
  // these and nothing more: `{ port: 1235, entrypoint: "event-orchid/dashboard" }`.
  ui?: UiEntry[];
}

// An `OrchidConfig` with every default filled in.
export type ResolvedOrchidConfig = Required<OrchidConfig>;

const PORT_RANGE_ERROR = '"port" must be a whole number between 0 and 65535.';

// Validates shape and applies defaults. Definitions stay opaque (`z.custom`);
// events are further validated by `buildEventRegistry`.
// Bounded so an out-of-range port is a config error the loader explains, rather
// than a raw `ERR_SOCKET_BAD_PORT` out of the listen call. 0 is allowed and means
// "any free port".
const portNumber = z
  .number()
  .int()
  .min(0, { error: PORT_RANGE_ERROR })
  .max(65535, { error: PORT_RANGE_ERROR });

const isFunction = (value: unknown): boolean => typeof value === "function";

const configSchema = z.object({
  port: portNumber.default(DEFAULT_PORT),
  db: z.string({ error: '"db" is required (a Postgres connection URL string).' }),
  events: z.record(z.string(), z.custom<EventDef>(), {
    error: '"events" is required (a Record<string, EventDef>).',
  }),
  tasks: z.record(z.string(), z.custom<TaskDef>()).default({}),
  pipelines: z.array(z.custom<PipelineDef>()).default([]),
  // Checked rather than opaque: a plain object here would pass config load and
  // then fail on every restart the host attempted, once per backoff.
  feeders: z
    .array(
      z.custom<FeederDef>(isFeederDef, {
        error: 'each entry in "feeders" must be a `defineFeeder({ ... })` result.',
      }),
    )
    .default([]),
  // A duplicate name is refused here rather than in the host: the name is how a
  // terminal is addressed, so two entries must not share one.
  launch: z
    .array(
      // Loose so `args` and `env` reach the check below rather than being
      // stripped: an entry written the old way has to fail, not half-run.
      z
        .looseObject({
          name: z.string().min(1, { error: 'each entry in "launch" needs a "name".' }),
          command: z.string().min(1, { error: 'each entry in "launch" needs a "command".' }),
          cwd: z.string().optional(),
          restart: z.enum(["always", "on-failure", "never"]).optional(),
        })
        .check((ctx) => {
          const legacy = legacyLaunchEntryError(ctx.value);
          if (legacy) {
            ctx.issues.push({ code: "custom", message: legacy, input: ctx.value });
          }
        }),
    )
    .default([])
    .check((ctx) => {
      const seen = new Set<string>();
      for (const entry of ctx.value) {
        if (seen.has(entry.name)) {
          ctx.issues.push({
            code: "custom",
            message: `duplicate launch entry name "${entry.name}".`,
            input: ctx.value,
          });
        }
        seen.add(entry.name);
      }
    }),
  // No name per entry: the task type is what identifies one. Two entries claiming
  // a type is refused, as a duplicate launch name is — it would resolve to either.
  sessionConfig: z
    .array(
      z.object({
        types: z
          .array(z.string().min(1))
          .min(1, { error: 'each entry in "sessionConfig" needs at least one task type.' }),
        cwd: z.string().optional(),
        maxConcurrent: z
          .number()
          .int()
          .min(1, { error: '"maxConcurrent" must be a whole number of 1 or more.' })
          .optional(),
        // Required: what works a task is the project's own, and orchid has no
        // command of its own to fall back on.
        command: z.union(
          [z.string().min(1), z.custom<(task: SessionTask) => string>(isFunction)],
          {
            error:
              'each entry in "sessionConfig" takes one shell string in "command", or a ' +
              "function of the task that returns one.",
          },
        ),
      }),
    )
    .default([])
    .check((ctx) => {
      const seen = new Set<string>();
      for (const entry of ctx.value) {
        for (const type of entry.types) {
          if (seen.has(type)) {
            ctx.issues.push({
              code: "custom",
              message: `task type "${type}" is claimed by two entries in "sessionConfig".`,
              input: ctx.value,
            });
          }
          seen.add(type);
        }
      }
    }),
  // Entrypoints are resolved when they are served, not here: an entry that points
  // nowhere costs that UI its port, not the boot.
  ui: z
    .array(
      z.object({
        port: portNumber,
        entrypoint: z.string({ error: 'each entry in "ui" needs an "entrypoint".' }),
      }),
    )
    .default([]),
});

// `args` and `env` were how a launch entry passed arguments and set variables
// back when it spawned without a shell. The rewrite into one `command` string is
// mechanical, so the error performs it: variables become the assignment prefix a
// shell reads them as, arguments become words.
function legacyLaunchEntryError(entry: Record<string, unknown>): string | undefined {
  const props = (["args", "env"] as const).filter((prop) => entry[prop] !== undefined);
  if (props.length === 0) return undefined;

  const env =
    typeof entry.env === "object" && entry.env !== null ? Object.entries(entry.env) : [];
  const args = Array.isArray(entry.args) ? entry.args : [];
  const folded = [
    ...env.map(([name, value]) => `${name}=${shellQuote(String(value))}`),
    ...(typeof entry.command === "string" ? [entry.command] : []),
    ...args.map((arg) => shellQuote(String(arg))),
  ].join(" ");

  const named = typeof entry.name === "string" ? ` "${entry.name}"` : "";
  return (
    `each entry in "launch" takes one shell string in "command"; ` +
    `${props.map((prop) => `"${prop}"`).join(" and ")} ` +
    `${props.length === 1 ? "is" : "are"} gone. ` +
    `Write entry${named} as: command: ${JSON.stringify(folded)}`
  );
}

export interface LoadedConfig {
  config: ResolvedOrchidConfig;
  events: EventRegistry;
  // A task definition's key in `config.tasks` — the CLI's `--type` name.
  // Undefined if the definition is not registered.
  taskTypeOf(def: TaskDef): string | undefined;
}

export class ConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConfigError";
  }
}

// Imports and validates the config in `dir` (`config.ts`, preferred, or
// `config.js`). The ESM cache pins the first import per path, so repeated calls
// for the same `dir` return the already-resolved config.
export async function loadConfig(dir: string): Promise<LoadedConfig> {
  const configPath = resolveConfigPath(dir);

  let module: { default?: unknown };
  try {
    module = await import(pathToFileURL(configPath).href);
  } catch (cause) {
    throw new ConfigError(configLoadErrorMessage(configPath, cause), { cause });
  }

  const config = module.default;
  if (config === null || typeof config !== "object") {
    throw new ConfigError(
      `Config at "${configPath}" must have a default export that is a config object ` +
        `(\`export default { ... } satisfies OrchidConfig\`).`,
    );
  }

  const resolved = parseConfig(config, configPath);

  let events: EventRegistry;
  try {
    events = buildEventRegistry(resolved.events);
  } catch (cause) {
    throw new ConfigError(
      `Invalid "events" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }

  const taskTypes = new Map<TaskDef, string>();
  for (const [type, def] of Object.entries(resolved.tasks)) {
    if (isReservedTaskType(type)) {
      throw new ConfigError(
        `Task "${type}" in config at "${configPath}" uses the reserved ` +
          `"${RESERVED_TASK_PREFIX}" namespace, which belongs to the tasks Orchid ships. ` +
          `Rename the entry in \`tasks\`.`,
      );
    }
    if (taskTypes.has(def)) {
      throw new ConfigError(
        `Task "${type}" in config at "${configPath}" reuses the same definition as ` +
          `task "${taskTypes.get(def)}". Each entry in \`tasks\` must be a distinct definition.`,
      );
    }
    taskTypes.set(def, type);
  }

  return {
    config: resolved,
    events,
    taskTypeOf: (def) => taskTypes.get(def),
  };
}

// This copy of the library, from `<package>/dist/config/config.js`.
const ORCHID_ROOT = resolve(fileURLToPath(new URL("../../", import.meta.url)));

/**
 * Refuses to run a project's own code under a copy of Orchid other than the one
 * the project imports. Both copies work alone; mixed, they do not — a pipeline's
 * actions are registered in one copy's module state and looked up in the other's,
 * which fails at the first entry action with an error naming none of this. Called
 * by the commands that load project modules into this process; a command that only
 * reads the config's port does not care whose copy wrote it.
 */
export function assertSingleOrchidCopy(dir: string): void {
  const project = projectOrchidRoot(dir);
  if (project === undefined || project === realpathSync(ORCHID_ROOT)) return;

  throw new ConfigError(
    `This project imports its own copy of event-orchid, and the \`orchid\` running here ` +
      `is a different one:\n` +
      `  the project's:  ${project}\n` +
      `  this command's: ${ORCHID_ROOT}\n` +
      `A project's pipelines and the runtime that starts them have to be the same copy. ` +
      `Run the project's own CLI — \`pnpm orchid\` (or \`npx orchid\`) — or drop the ` +
      `dependency and use a global install alone.`,
  );
}

// The copy a bare `event-orchid` import resolves to from `dir`, found the way Node
// finds it: the nearest `node_modules/event-orchid` at or above it.
function projectOrchidRoot(dir: string): string | undefined {
  let at = resolve(dir);
  for (;;) {
    const candidate = join(at, "node_modules", "event-orchid");
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    const parent = dirname(at);
    if (parent === at) return undefined;
    at = parent;
  }
}

const CONFIG_FILENAMES = ["config.ts", "config.js"];

function resolveConfigPath(dir: string): string {
  for (const name of CONFIG_FILENAMES) {
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new ConfigError(`No config.ts or config.js found in "${dir}".`);
}

// The Node-version hint applies only to `.ts` type stripping; anything else
// (including a `.js` syntax error) surfaces the underlying error as-is.
function configLoadErrorMessage(configPath: string, cause: unknown): string {
  const code = (cause as { code?: string } | undefined)?.code;
  const message = cause instanceof Error ? cause.message : String(cause);

  const isTypeScript = configPath.endsWith(".ts");
  if (isTypeScript && (code === "ERR_UNKNOWN_FILE_EXTENSION" || cause instanceof SyntaxError)) {
    return (
      `Failed to load config from "${configPath}". Orchid runs a TypeScript config directly ` +
      `via Node's native type stripping, which requires Node >= 24 and erasable-syntax ` +
      `TypeScript only. Check your Node version (\`node --version\`) and that the config uses ` +
      `only type annotations Node can strip (no enums, namespaces, or parameter properties) — ` +
      `or use a plain config.js instead.`
    );
  }

  return `Config at "${configPath}" threw while loading: ${message}`;
}

function parseConfig(config: unknown, configPath: string): ResolvedOrchidConfig {
  const result = configSchema.safeParse(config);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const field = issue.path.length ? issue.path.join(".") : "config";
        return `${field}: ${issue.message}`;
      })
      .join("; ");
    throw new ConfigError(`Config at "${configPath}" is invalid: ${details}.`);
  }
  return result.data;
}
