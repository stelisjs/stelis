// `orchid start`: the whole declared system in one process. Composes the pieces
// each in the order the next one needs, prints what a human has to know, and
// takes it all down again on a signal.

import { Pool } from "pg";
import { loadConfig, ConfigError } from "../config.js";
import { EventLog } from "../event-log.js";
import { EventStore } from "../event-store.js";
import { buildEventRegistry, type EventRegistry } from "../event.js";
import { PipelineRouter } from "../pipeline-router.js";
import { buildTaskRegistry, installRuntime, uninstallRuntime } from "../runtime.js";
import { createOrchidServer } from "../server.js";
import { systemEvents } from "../system/index.js";
import { TaskBoard, type TaskState } from "../task-board.js";
import { TaskService } from "../task-service.js";
import { isReservedTaskType } from "../task.js";
import { CliError } from "./shared.js";

// A started system and the one call that takes it down.
export interface RunningOrchid {
  port: number;
  stop(): Promise<void>;
}

export async function start(cwd = process.cwd()): Promise<RunningOrchid> {
  const { config, events: projectEvents } = await loadConfigOrExplain(cwd);

  const pool = new Pool({ connectionString: config.db });
  // Every failure from here on has to undo what already came up, or a partial
  // boot leaves the pool (and possibly the port) held by a process that then
  // exits reporting something unrelated.
  // Popped rather than iterated, so shutdown is safe to re-enter: a second
  // interrupt arriving mid-teardown must not close everything twice.
  const started: (() => void | Promise<void>)[] = [async () => await pool.end()];
  const unwind = async () => {
    while (started.length > 0) {
      const undo = started.pop()!;
      try {
        await undo();
      } catch (err) {
        // Everything still on the stack — the pool above all — has to come down
        // regardless, so a failing step does not stop the unwind. It does not
        // pass silently either: on the boot-failure path it would otherwise
        // replace the error that caused the shutdown.
        warn(`Shutdown step failed: ${reason(err)}`);
      }
    }
  };

  try {
    const store = new EventStore(pool);
    await ensureSchemaOrExplain(store, config.db);

    // The append registry is the project's events *plus* Orchid's own: an append
    // resolves its type here and throws on a miss, and every task lifecycle
    // transition is an `orchid.*` event. Merged as registries, keyed by event
    // name: merging the source records instead would let a project's `events`
    // key shadow a system definition, since those keys are arbitrary while the
    // `orchid.` prefix a system event's *name* carries is closed to projects.
    const events: EventRegistry = new Map([
      ...buildEventRegistry(systemEvents),
      ...projectEvents,
    ]);
    const log = new EventLog({ store, registry: events });

    const taskBoard = new TaskBoard({ log, warn });
    await taskBoard.start();
    started.push(() => taskBoard.stop());

    // The registry the runtime resolves a dispatch through, which must include
    // the system tasks — `config.tasks` alone leaves `orchid.ask` unresolvable.
    const taskRegistry = buildTaskRegistry(config.tasks);
    installRuntime({ log, registry: taskRegistry });
    started.push(() => uninstallRuntime());

    const taskService = new TaskService({ log, taskBoard, taskRegistry, warn });

    const pipelineRouter = new PipelineRouter({
      log,
      pipelines: config.pipelines,
      tasks: config.tasks,
      warn,
    });
    // Boot replay: no machine state is in the log, so every pipeline that was
    // in flight when the last process died is marked abandoned here.
    await pipelineRouter.start();
    started.push(() => pipelineRouter.stop());

    const server = createOrchidServer({ log, events, pipelineRouter, taskService, warn });
    const port = await listenOrExplain(server, config.port);
    started.push(async () => await server.close());

    // Feeders and the config-declared UIs start here, after the API is up and
    // before the summary that lists their URLs.

    printSummary(port, taskBoard);

    return { port, stop: unwind };
  } catch (err) {
    await unwind();
    throw err;
  }
}

// Warnings from the fold, the router and the server: diagnostics a human running
// the process should see, but which are nobody's failure to handle.
function warn(message: string): void {
  console.warn(message);
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function loadConfigOrExplain(cwd: string) {
  try {
    return await loadConfig(cwd);
  } catch (err) {
    if (err instanceof ConfigError) {
      throw new CliError(err.message);
    }
    throw err;
  }
}

async function ensureSchemaOrExplain(store: EventStore, db: string): Promise<void> {
  try {
    await store.ensureSchema();
  } catch (err) {
    if (isConnectionRefused(err)) {
      throw new CliError(
        `Cannot connect to Postgres at ${redactUrl(db)}.\n` +
          `Start it with \`docker compose up -d\`, or point \`db\` in your config elsewhere.`,
      );
    }
    throw err;
  }
}

async function listenOrExplain(
  server: { listen(port?: number): Promise<number> },
  port: number,
): Promise<number> {
  try {
    return await server.listen(port);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new CliError(
        `Port ${port} is already in use — another \`orchid start\` may be running. ` +
          `Change \`port\` in your config or stop the other process.`,
      );
    }
    throw err;
  }
}

// `pg` reports an unreachable server as the socket error it saw, and a DNS miss
// looks the same to a user: nothing is listening where the config points.
function isConnectionRefused(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EHOSTUNREACH";
}

// The connection URL carries the password, and this string is going to a
// terminal that may be shared or pasted.
function redactUrl(db: string): string {
  try {
    const url = new URL(db);
    if (url.password) url.password = "***";
    return url.toString();
  } catch {
    return db;
  }
}

// The startup printout: where the system is, then the work waiting for someone,
// each with the command that takes it.
function printSummary(port: number, taskBoard: TaskBoard): void {
  console.log(`orchid server    http://localhost:${port}        (api + sse firehose)`);
  console.log("");

  const pending = taskBoard.query().filter((task) => task.status === "pending");
  console.log(`pending tasks: ${pending.length}`);
  for (const task of pending) {
    console.log(`  ${task.taskId}  ${task.taskType}  ${inputSummary(task)}`);
    // A reserved type is work for a human — an `orchid.ask` is answered, not
    // handed to an agent — so the hint names the command that can take it.
    const command = isReservedTaskType(task.taskType) ? "answer" : "claude";
    console.log(`        → orchid ${command} ${task.taskId}`);
  }
}

// Enough of a task's input to tell two of them apart. Long and multi-line values
// — a task's `prompt` and `context` above all — would bury the list, so only
// short scalars are shown.
const SUMMARY_VALUE_LIMIT = 40;

function inputSummary(task: TaskState): string {
  const fields = Object.entries(task.input)
    .map(([field, value]) => [field, summaryValue(value)] as const)
    .filter((entry): entry is readonly [string, string] => entry[1] !== undefined)
    .map(([field, value]) => `${field}: ${value}`);
  return fields.length === 0 ? "{}" : `{ ${fields.join(", ")} }`;
}

function summaryValue(value: unknown): string | undefined {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value !== "string") return undefined;
  if (value.length > SUMMARY_VALUE_LIMIT || value.includes("\n")) return undefined;
  return JSON.stringify(value);
}
