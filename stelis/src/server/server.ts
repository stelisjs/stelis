// The HTTP layer: every route, the shape of an error response, and the query
// and body parsing in front of the services that do the work.

import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import express, { type NextFunction, type Request, type Response } from "express";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { EventLog } from "../event-store/event-log.js";
import { namesStoredSecret } from "../event-store/secret-ref.js";
import type { TaskLogSummary, TaskLogQuery, TaskLogPage } from "../logs/task-log-store.js";
import type { ReopenRefusal, SessionHealth } from "../runs/terminal.js";
import {
  CompletionValidationError,
  HttpError,
  NoPendingTask,
  ChatNotReady,
  NotAChatSession,
  PromptRenderError,
  TaskAlreadyTerminal,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownTask,
  UnknownTool,
  UnknownWorkflow,
} from "../tasks/errors.js";
import type { ChatService } from "../bots/chat-service.js";
import { DynamicBotError } from "../bots/dynamic-bot-registry.js";
import {
  EVENT_KINDS,
  isReservedEventName,
  type EventKind,
  type EventRegistry,
  type PendingEvent,
} from "../event-store/event.js";
import type { CommandOutcome, CommandRegistry, PendingCommand } from "../event-store/command.js";
import type { WorkflowRouter } from "../tasks/workflow-router.js";
import { HANDLER_ORIGIN_PREFIX, workflowNameFromOrigin } from "../tasks/workflow.js";
import type { WarningHook } from "../tasks/task-board.js";
import { SSE_CAUGHT_UP } from "../client/sse.js";
import type { TaskQuery, TaskService } from "../tasks/task-service.js";
import { reportCompletion } from "../tasks/completion-report.js";
import { inspectInputSchema, type JsonSchema } from "../tasks/schema-inspection.js";
import { afterResponse } from "./after-response.js";
import { createStelisMcpEndpoint } from "../mcp/server.js";
import { runProjectTool, validateMcpTools, type StelisMcpConfig } from "../mcp/project-tools.js";
import { reason } from "../client/http.js";
import type { PluginOptions } from "../config/plugin-options.js";
import type { PluginSettings } from "../config/plugin-settings.js";
import type { TriggerTemplate } from "../stelisEvents.js";
import type { TriggerList } from "../triggers/trigger-registry.js";

// Loopback only: the API has no auth, and every event it accepts can spawn a
// workflow instance and dispatch work.
const HOST = "127.0.0.1";

// Comment frames keep proxies and idle-socket timeouts from dropping a stream
// that has no events to send.
const DEFAULT_HEARTBEAT_MS = 15_000;

// The origin recorded for an emit that does not name one.
const DEFAULT_ORIGIN = "http";

// A UI is served on a port of its own, so every call it makes to the API is
// cross-origin and the browser needs to be told the API accepts it. Only loopback
// origins are told that: there is no auth here, and a page on the open web must
// not be able to read the log or emit into it just because a developer has stelis
// running.
const ALLOWED_ORIGIN_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

// The methods a browser sends without asking first. Everything else is
// preflighted, and a preflight this middleware does not answer is never followed
// by the real request.
const UNPREFLIGHTED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function allowLoopbackOrigins(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin === undefined) {
    next();
    return;
  }
  if (!isLoopbackOrigin(origin)) {
    // A refused preflight is enough for a JSON body, but not for every write: a
    // multipart upload is a simple request, which a browser sends without asking.
    // Its response is unreadable to the page either way. The write is what has
    // to be refused.
    if (UNPREFLIGHTED_METHODS.has(req.method)) {
      next();
      return;
    }
    sendError(
      res,
      new HttpError(403, "foreign_origin", `Origin "${origin}" is not a loopback origin.`),
    );
    return;
  }
  // Echoed rather than `*`, so a response is attributable to the origin that
  // asked for it and a cache cannot serve one origin's response to another.
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "origin");

  if (req.method === "OPTIONS") {
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    // What an emit and a resumed stream send. A JSON body is what makes a POST
    // preflighted in the first place.
    res.setHeader(
      "access-control-allow-headers",
      [
        "content-type",
        "last-event-id",
        "mcp-protocol-version",
        "mcp-method",
        "mcp-name",
        "mcp-param-taskid",
        "mcp-param-timeoutms",
      ].join(", "),
    );
    res.setHeader("access-control-max-age", "600");
    res.status(204).end();
    return;
  }
  next();
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return ALLOWED_ORIGIN_HOSTS.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

// Bodies here are hand-written events and task completions; anything larger is a
// mistake or an attack, and buffering it would be unbounded memory.
const MAX_BODY_SIZE = "1mb";

// How long a `wait` holds a connection before answering 204. Kept under the
// timeouts of what sits in front of it, a proxy or an agent's tool call, so
// the client, not the middle, decides whether to re-enter.
const DEFAULT_WAIT_TIMEOUT_MS = 25_000;

const emitBody = z.object({
  type: z.string(),
  payload: z.unknown(),
  origin: z.string().optional(),
  // No `workflowId`: the router delivers an event carrying one into that
  // instance's handler, so an emit must not be able to name one.
  taskId: z.string().optional(),
  correlationId: z.string().optional(),
});

const emitBatchBody = z.array(emitBody);

const EMIT_SHAPE = "{ type, payload, origin?, taskId?, correlationId? }";

type RunLineage = Pick<z.infer<typeof emitBody>, "taskId" | "correlationId">;

function runOf({ taskId, correlationId }: RunLineage): RunLineage {
  return { taskId, correlationId };
}

function namesRun(run: RunLineage): boolean {
  return Object.values(run).some((field) => field !== undefined);
}

function describeRun({ taskId, correlationId }: RunLineage): string {
  return [
    taskId === undefined ? undefined : `task "${taskId}"`,
    correlationId === undefined ? undefined : `correlation "${correlationId}"`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
}

const claimBody = z.object({
  taskId: z.string().optional(),
  type: z.string().optional(),
  origin: z.string().optional(),
  filters: z
    .object({
      strict: z.record(z.string(), z.unknown()).optional(),
      lenient: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
});

const completionBody = z.object({ data: z.record(z.string(), z.unknown()).optional() });

const chatMessageBody = z.object({ content: z.string() });
const sayBody = z.strictObject({ taskId: z.string().min(1), content: z.string() });
const doneBody = z.strictObject({ taskId: z.string().min(1) });
const toolBody = z.object({
  taskId: z.string().min(1),
  tool: z.string().min(1),
  input: z.unknown(),
});
const messageSide = z.enum(["user", "bot"]);
const chatStatus = z.enum(["idle", "running"]);

const positionParam = z.string().regex(/^\d+$/).transform(Number);
const limitParam = z
  .string()
  .regex(/^[1-9]\d*$/)
  .transform(Number);

const eventsQuery = z
  .object({
    from: positionParam.optional(),
    limit: limitParam.optional(),
    types: z.union([z.string(), z.array(z.string())]).optional(),
    kinds: z.union([z.string(), z.array(z.string())]).optional(),
    correlationId: z.union([z.string(), z.array(z.string())]).optional(),
    causationId: z.union([z.string(), z.array(z.string())]).optional(),
    streamId: z.union([z.string(), z.array(z.string())]).optional(),
    origin: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .catchall(z.unknown());

const lastEventQuery = z.object({ type: z.string().min(1) }).strict();

const logCursor = z
  .string()
  .regex(/^[0-9]+$/)
  .refine((value) => BigInt(value) <= 9223372036854775807n);

const logEntriesQuery = z
  .object({
    before: logCursor.optional(),
    after: logCursor.optional(),
    task: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .refine((value) => value.before === undefined || value.after === undefined);

// Absent means the log's default, events only.
function kindsOf(raw: unknown): EventKind[] | undefined {
  const values = many(raw);
  if (values.length === 0) return undefined;
  for (const value of values) {
    if (!EVENT_KINDS.includes(value as EventKind)) {
      throw new HttpError(
        400,
        "invalid_kinds",
        `Query parameter \`kinds\` takes "event" or "command", not "${value}".`,
      );
    }
  }
  return values as EventKind[];
}

// What a dashboard terminal is allowed to send: keystrokes and its size.
const terminalMessage = z.union([
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({ type: z.literal("resize"), cols: z.number(), rows: z.number() }),
]);

// What the terminal endpoint needs of a PTY host: one terminal per name, the
// task id a run is claimed under.
export interface TerminalHost {
  has(name: string): boolean;
  scrollback(name: string): readonly string[];
  subscribe(name: string, listener: (chunk: string) => void): () => void;
  input(name: string, data: string): void;
  resize(name: string, cols: number, rows: number): void;
}

export interface SessionTerminals extends TerminalHost {
  snapshot(): SessionHealth[];
}

// What the reopen endpoint needs: starting a step's recorded `reopen` command.
// Its own seam rather than part of `SessionTerminals`: the
// terminal mux also serves bot sessions, which have no reopen command.
export interface SessionReopens {
  reopen(taskId: string): ReopenRefusal | undefined;
}

// What the log endpoints need of the store: the index a reader finds a log in,
// and the log itself.
export interface TaskLogReads {
  index(taskId?: string): Promise<readonly TaskLogSummary[]>;
  entries?(query?: TaskLogQuery): Promise<TaskLogPage>;
  read(taskId: string): Promise<readonly string[]>;
}

export interface TriggerStore {
  snapshot(): TriggerList;
  save(input: unknown): Promise<TriggerList>;
}

export interface StelisServerOptions {
  pluginSettings?: PluginSettings;
  pluginOptions?: PluginOptions;
  log: EventLog;
  // The append registry: `config.events` plus Stelis's own system events.
  events: EventRegistry;
  triggerTemplates?: readonly TriggerTemplate[];
  // Only `stelis start` composes one.
  triggers?: TriggerStore;
  // The command registry: `config.commands` plus Stelis's own; what
  // `POST /api/commands` validates against.
  commands?: CommandRegistry;
  mcp?: StelisMcpConfig;
  // Only `stelis start` composes one.
  workflowRouter?: WorkflowRouter;
  // `false` refuses `POST /api/events` from a browser. Defaults to `true`.
  emitFromUi?: boolean;
  taskService: TaskService;
  // The muxed bot session and step hosts, when this server has them; only `stelis
  // start` composes one. The wire contract the terminal endpoint needs, not the
  // class, so a test can stand in for it.
  sessions?: SessionTerminals;
  // The reopen seam over the workflow-step host, apart from the mux above
  // because that mux cannot reopen.
  reopens?: SessionReopens;
  // Where a run's output was recorded, likewise. Without one the log
  // endpoints answer with nothing recorded rather than 404: a UI asks the same
  // question either way.
  taskLogs?: TaskLogReads;
  // The task types the config declares, in declaration order. System tasks are
  // not among them, the same way they are not in `config.tasks`.
  taskTypes?: readonly string[];
  // The chat operations, when this server hosts bots; only `stelis start`
  // composes one. Without it the chat routes answer 404 for every bot.
  chats?: ChatService;
  // Interval between SSE heartbeat comments. Tests shorten it.
  heartbeatMs?: number;
  // Where a request that failed with a 500 reports its real cause, which the
  // response body deliberately withholds. Defaults to a no-op.
  warn?: WarningHook;
}

function registryView(
  definitions: ReadonlyMap<string, { name: string; schema: z.ZodType }>,
): { name: string; schema: JsonSchema }[] {
  return [...definitions.values()]
    .map((def) => ({ name: def.name, schema: inspectInputSchema(def.schema).schema }))
    .sort((a, b) => Number(isReservedEventName(a.name)) - Number(isReservedEventName(b.name)));
}

export interface StelisServer {
  // Binds the port and resolves with the port actually bound (0 = ephemeral).
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * The Stelis HTTP API: generic validated emit, the SSE event firehose, the
 * workflow snapshot, and the task endpoints used by scripts and operators. No
 * auth: v0 is a localhost tool.
 */
export function createStelisServer(options: StelisServerOptions): StelisServer {
  const { log, events, workflowRouter, taskService, sessions, reopens, taskLogs, chats } = options;
  const commands = options.commands ?? new Map();
  const emitFromUi = options.emitFromUi ?? true;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const warn = options.warn ?? (() => {});
  const taskTypes = options.taskTypes ?? [];

  // One controller per open SSE stream. A stream never ends by itself, so
  // `close()` has to abort them or it would wait forever for the connections.
  const streams = new Set<AbortController>();

  // `at` is the index within a batch, so a rejection names which one was refused.
  function validateAgainst(
    registry: ReadonlyMap<string, { schema: z.ZodType }>,
    noun: EventKind,
    body: z.infer<typeof emitBody>,
    at?: number,
  ): { type: string; payload: unknown } {
    const { type, payload } = body;
    const where = at === undefined ? "" : ` at index ${at}`;
    const Noun = noun === "event" ? "Event" : "Command";

    // The `stelis.` namespace is never accepted over HTTP, except for the
    // commands Stelis registers itself: an agent or a UI must not be able to
    // fake a lifecycle transition.
    if (isReservedEventName(type) && !(noun === "command" && registry.has(type))) {
      throw new HttpError(
        400,
        `reserved_${noun}_type`,
        `${Noun} type "${type}"${where} is a system ${noun} and cannot be ${noun === "event" ? "emitted" : "sent"}.`,
      );
    }
    const def = registry.get(type);
    if (def === undefined) {
      throw new HttpError(
        400,
        `unknown_${noun}_type`,
        `${Noun} type "${type}"${where} is not in the registry.`,
      );
    }
    // A caller may store a secret, but reading one back is for handlers alone.
    if (namesStoredSecret(def.schema, payload)) {
      throw new HttpError(
        400,
        "secret_ref_refused",
        `${Noun} "${type}"${where} names a stored secret. Over HTTP a secret field takes the value itself.`,
      );
    }
    const validated = def.schema.safeParse(payload);
    if (!validated.success) {
      throw new HttpError(
        400,
        "invalid_payload",
        `Invalid payload for ${noun} "${type}"${where}.`,
        validated.error.issues,
      );
    }
    return { type, payload: validated.data };
  }

  function validateEmit(body: z.infer<typeof emitBody>, at?: number): PendingEvent {
    return validateAgainst(events, "event", body, at);
  }

  function validateSend(body: z.infer<typeof emitBody>): PendingCommand {
    return { kind: "command", ...validateAgainst(commands, "command", body) };
  }

  // Those origins are the only place a dead instance's name survives in the log,
  // so a caller must not be able to stamp one.
  function validateOrigin(origin: string | undefined): void {
    if (origin === undefined) return;
    if (workflowNameFromOrigin(origin) !== undefined) {
      throw new HttpError(
        400,
        "reserved_origin",
        `Origin "${origin}" is reserved for workflow instances.`,
      );
    }
    if (origin.startsWith(HANDLER_ORIGIN_PREFIX)) {
      throw new HttpError(400, "reserved_origin", `Origin "${origin}" is reserved for handlers.`);
    }
  }

  async function append(body: unknown, validate: typeof validateEmit | typeof validateSend) {
    const parsed = parseBody(emitBody, body, EMIT_SHAPE);
    validateOrigin(parsed.origin);
    const [envelope] = await log.append(validate(parsed), {
      origin: parsed.origin ?? DEFAULT_ORIGIN,
      ...runOf(parsed),
      external: true,
    });
    return envelope;
  }

  const emit = (body: unknown) => append(body, validateEmit);
  const send = (body: unknown) => append(body, validateSend);

  // A batch is one fact, so every event is validated before any of them is
  // appended: one the registry refuses leaves nothing of the batch in the log.
  async function emitBatch(body: unknown) {
    const bodies = parseBody(emitBatchBody, body, `an array of ${EMIT_SHAPE}`);
    const named = new Set(bodies.flatMap((one) => (one.origin === undefined ? [] : [one.origin])));
    if (named.size > 1) {
      throw new HttpError(
        400,
        "mixed_origins",
        `One append carries one origin, and this batch names ${named.size}: ` +
          [...named].map((origin) => `"${origin}"`).join(", ") +
          ".",
      );
    }
    const [origin] = named;
    validateOrigin(origin);

    const runs = new Map<string, RunLineage>();
    for (const one of bodies) {
      const run = runOf(one);
      if (namesRun(run)) runs.set(JSON.stringify(run), run);
    }
    if (runs.size > 1) {
      throw new HttpError(
        400,
        "mixed_runs",
        `One append belongs to one run, and this batch names ${runs.size}: ` +
          [...runs.values()].map(describeRun).join("; ") +
          ".",
      );
    }
    const [run] = runs.values();

    const pending = bodies.map((one, at) => validateEmit(one, at));
    return await log.append(pending, { origin: origin ?? DEFAULT_ORIGIN, ...run, external: true });
  }

  // History from `from` (exclusive), then live. `id:` is the global position, so
  // a reconnecting client's `Last-Event-ID` resumes exactly where it left off.
  async function stream(req: Request, res: Response): Promise<void> {
    const fromPosition = fromQuery(req.query.from) ?? position(req.header("last-event-id")) ?? 0;

    const controller = new AbortController();
    streams.add(controller);
    res.on("close", () => controller.abort());
    // A client that vanishes mid-write must not take the process down.
    res.on("error", () => controller.abort());

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    // Nothing is written until the first event, which may never come, and the
    // client's request only resolves once the headers are out.
    res.flushHeaders();

    const heartbeat = setInterval(() => res.write(": ping\n\n"), heartbeatMs);
    try {
      for await (const event of log.readThenLive({
        fromPosition,
        kinds: kindsOf(req.query.kinds),
        signal: controller.signal,
        // A named frame rather than a `data:` one: a client's message handler
        // parses every `data:` as an event, and this is not one.
        onCaughtUp: () => res.write(`event: ${SSE_CAUGHT_UP}\ndata: {}\n\n`),
      })) {
        const frame = `id: ${event.position}\ndata: ${JSON.stringify(event)}\n\n`;
        // Waiting for `drain` is what makes a slow client slow: without it the
        // frames pile up in the response buffer instead, unbounded. The wait ends
        // with the stream, so an abort resolves it rather than hanging on a dead
        // socket.
        if (!res.write(frame)) {
          await once(res, "drain", { signal: controller.signal }).catch(() => {});
        }
      }
    } finally {
      clearInterval(heartbeat);
      streams.delete(controller);
      if (!res.writableEnded) res.end();
    }
  }

  const app = express();
  const version = packageVersion();
  validateMcpTools(options.mcp?.tools ?? []);
  const mcp = createStelisMcpEndpoint({
    mcp: options.mcp,
    runProjectTool: (tool, input, signal, taskId) => {
      if (workflowRouter === undefined)
        throw new Error("This server has no command router for MCP tools.");
      return runProjectTool(tool, input, log, workflowRouter, { origin: "mcp", taskId }, signal);
    },
    taskService,
    version,
    isWorkflowLive: (workflowId) => workflowRouter?.isLive(workflowId) ?? false,
    chats,
    warn,
  });
  // Ahead of the body parser: a body it rejects goes straight to the error
  // handler, skipping every middleware after it, and a 413 without the CORS
  // header reaches a UI as an unexplained network failure.
  app.use(allowLoopbackOrigins);
  // Keep malformed JSON in the MCP adapter so it can return a JSON-RPC parse
  // error, but cap the raw bytes before that adapter buffers and parses them.
  app.all("/mcp", express.raw({ limit: MAX_BODY_SIZE, type: "application/json" }), (req, res) =>
    mcp.handle(req, res),
  );
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  // Every answer under `/api` is the state of a running process at the moment it
  // was asked. Express stamps an ETag on each of them, and without this a client
  // polling for a change, a dashboard watching a workflow instance, is handed
  // its own earlier answer by its cache instead.
  app.use("/api", (_req, res, next) => {
    res.setHeader("cache-control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version });
  });

  // An array answers with one envelope per event, in the order they were sent; a
  // single object with a single envelope.
  app.post("/api/events", async (req, res) => {
    // A browser sends `Origin` on every POST; a script or a worker sends none.
    if (!emitFromUi && req.headers.origin !== undefined) {
      throw new HttpError(
        403,
        "emit_from_ui_off",
        "This server takes no events from a browser (`emitFromUi: false`). " +
          "Send a command instead, with `send()` or `POST /api/commands`, and let its handler emit.",
      );
    }
    const body: unknown = req.body;
    res.json(Array.isArray(body) ? await emitBatch(body) : await emit(body));
  });

  // One command per request: a command is one request to one handler. The
  // await is capped so a slow handler cannot hold the request open.
  app.post("/api/commands", async (req, res) => {
    const body: unknown = req.body;
    if (Array.isArray(body)) {
      throw new HttpError(400, "invalid_body", `Expected one ${EMIT_SHAPE}, not an array.`);
    }
    const awaited = awaitFlag(req.query.await);
    const requested = waitTimeout(req.query.timeoutMs);
    const controller = new AbortController();
    if (awaited) res.on("close", () => controller.abort());
    const command = await send(body);
    if (!awaited) {
      res.json(command);
      return;
    }
    let outcome: CommandOutcome = { command, status: "pending", caused: [] };
    if (workflowRouter?.handles(command.type)) {
      const timer = setTimeout(() => controller.abort(), requested);
      try {
        outcome = await workflowRouter.awaitCommand(command, controller.signal);
      } finally {
        clearTimeout(timer);
      }
      if (res.closed) return;
    }
    res.status(outcome.status === "pending" ? 202 : 200).json(outcome);
  });

  app.get("/api/events", async (req, res) => {
    const { from, types, kinds, limit, correlationId, causationId, streamId, origin, ...rest } =
      parseQuery(eventsQuery, req.query);
    const typeList = many(types);
    const kindList = kindsOf(kinds);
    const cause = single(causationId);
    const stream = single(streamId);
    const source = single(origin);
    const filters: Record<string, string> = {};
    for (const [field, raw] of Object.entries(rest)) {
      const value = single(raw);
      if (value !== undefined) filters[field] = value;
    }

    const collected = [];
    for await (const event of log.read({
      fromPosition: from ?? 0,
      types: typeList.length > 0 ? typeList : undefined,
      kinds: kindList,
      correlationId: single(correlationId),
    })) {
      if (cause !== undefined && event.causationId !== cause) continue;
      if (stream !== undefined && event.streamId !== stream) continue;
      if (source !== undefined && event.origin !== source) continue;
      if (!matchesPayload(event.payload, filters)) continue;
      collected.push(event);
      if (limit !== undefined && collected.length > limit) collected.shift();
    }
    res.json({ events: collected });
  });

  app.get("/api/events/last", async (req, res) => {
    const { type } = parseQuery(lastEventQuery, req.query);
    res.json({ event: (await log.readLast(type)) ?? null });
  });

  app.get("/api/events/stream", stream);

  // One entry per run this process has spawned, live and finished alike.
  // Run state lives in the host's memory, like a workflow instance's; a
  // server composed without one answers with an empty list, not a 404.
  // `reopenable` marks commands available from the step host's current runs.
  app.get("/api/runs", (_req, res) => {
    res.json({ runs: sessions?.snapshot() ?? [] });
  });

  // 201 and done: the run lands in `GET /api/runs` and its terminal on the
  // socket, which is where the caller looks either way.
  app.post("/api/runs/:taskId/reopen", (req, res) => {
    const taskId = req.params.taskId;
    const refusal = reopens === undefined ? "not-declared" : reopens.reopen(taskId);
    if (refusal !== undefined) throw refusedReopen(refusal);
    res.status(201).json({});
  });

  // Held only in the router's memory, never in the log, so the dashboard reads
  // it here rather than folding it.
  app.get("/api/workflows", (_req, res) => {
    res.json({
      workflows: workflowRouter?.snapshot() ?? [],
      definitions: workflowRouter?.definitions() ?? [],
    });
  });

  // Long poll for how an instance ended. `{ pending: true }` means "ask again":
  // the instance is known and still running.
  app.get("/api/workflows/:id/wait", async (req, res) => {
    const workflowId = req.params.id;
    if (workflowRouter === undefined) throw new UnknownWorkflow(workflowId);
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), waitTimeout(req.query.timeoutMs));
    let outcome;
    try {
      outcome = await workflowRouter.awaitInstance(workflowId, controller.signal);
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) return;
    res.json(outcome ?? { pending: true });
  });

  // The chat surface. A bot's chats are minted here; a message in either
  // direction is an event before it is anything else.
  function chatService(): ChatService {
    if (chats === undefined) throw new HttpError(404, "no_bots", "This server hosts no bots.");
    return chats;
  }

  app.get("/api/plugins", async (_req, res) => {
    res.json({ plugins: (await options.pluginSettings?.list()) ?? [] });
  });

  app.get("/api/plugins/:name/options/:source", async (req, res) => {
    if (!options.pluginOptions)
      throw new HttpError(404, "unknown_field_options", "No lookup providers are configured.");
    res.json(await options.pluginOptions.get(String(req.params.name), String(req.params.source)));
  });

  app.post("/api/plugins/:name/settings", async (req, res) => {
    if (!options.pluginSettings)
      throw new HttpError(404, "unknown_plugin", "No plugins are configured.");
    res.json(await options.pluginSettings.save(String(req.params.name), req.body));
  });

  app.get("/api/bots", (_req, res) => {
    res.json({
      bots: (chats?.bots() ?? []).map((bot) => ({
        id: bot.id,
        name: bot.name,
        tools: bot.mcpTools.map((tool) => tool.name),
        ...chats?.dynamicBotInstance(bot.id),
      })),
    });
  });

  app.get("/api/dynamic-bot-templates", (_req, res) => {
    res.json({ templates: chats?.dynamicBotTemplates() ?? [] });
  });

  app.get("/api/triggers", (_req, res) => {
    res.json(options.triggers?.snapshot() ?? { triggers: [], version: 0 });
  });

  app.put("/api/triggers", async (req, res) => {
    if (options.triggers === undefined)
      throw new HttpError(404, "no_triggers", "This server keeps no triggers.");
    res.json(await options.triggers.save(req.body));
  });

  const registry = {
    events: registryView(events),
    commands: registryView(commands),
    triggerTemplates: options.triggerTemplates ?? [],
  };
  app.get("/api/registry", (_req, res) => {
    res.json(registry);
  });

  app.post("/api/bots/preview", async (req, res) => {
    res.json(
      await chatService().previewDynamicBot(req.body, `http://localhost:${req.socket.localPort}`),
    );
  });

  app.post("/api/bots", async (req, res) => {
    res.status(201).json(await chatService().createDynamicBot(req.body));
  });

  app.put("/api/bots/:bot", async (req, res) => {
    res.json(await chatService().updateDynamicBot(req.params.bot, req.body));
  });

  app.post("/api/bots/:bot/chats", async (req, res) => {
    res.status(201).json(await chatService().open(req.params.bot));
  });

  app.get("/api/chats", (req, res) => {
    res.json({ chats: chats?.list(single(req.query.bot)) ?? [] });
  });

  app.get("/api/chats/:id", (req, res) => {
    res.json(chatService().get(req.params.id));
  });

  app.get("/api/chats/:id/messages", (req, res) => {
    const from = optionalEnum(messageSide, req.query.from, "from");
    res.json({ messages: chatService().messages(req.params.id, single(req.query.after), from) });
  });

  // 202: the reply comes later, through `wait`.
  app.post("/api/chats/:id/messages", async (req, res) => {
    const service = chatService();
    if (!req.is("multipart/form-data")) {
      const { content } = parseBody(chatMessageBody, req.body ?? {}, "{ content }");
      res.status(202).json(await service.receive(req.params.id, content));
      return;
    }
    res.status(202).json(await service.receiveUpload(req.params.id, req));
  });

  app.get("/api/chats/:id/attachments/:attachmentId", (req, res, next) => {
    const service = chatService();
    const attachment = service
      .messages(req.params.id)
      .flatMap((message) => message.attachments ?? [])
      .find((file) => file.attachmentId === req.params.attachmentId);
    if (!attachment) throw new HttpError(404, "unknown_attachment", "Unknown attachment.");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Type", attachment.mediaType);
    res.download(
      service.attachments.path(attachment.attachmentId),
      attachment.filename,
      // The default store lives under .stelis; ownership and the UUID path are checked above.
      { dotfiles: "allow" },
      (error) => {
        if (error)
          next(
            (error as NodeJS.ErrnoException).code === "ENOENT"
              ? new HttpError(404, "unknown_attachment", "Attachment file is missing.")
              : error,
          );
      },
    );
  });

  // Long poll for the next message from one side, or a status change. Naming
  // the running session as `taskId` hands it the next queued user message.
  app.get("/api/chats/:id/wait", async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const service = chatService();
    const taskId = single(req.query.taskId);
    const result = await service.wait(req.params.id, {
      after: single(req.query.after),
      from: optionalEnum(messageSide, req.query.from, "from"),
      taskId,
      status: optionalEnum(chatStatus, req.query.status, "status"),
      signal: controller.signal,
      timeoutMs: waitTimeout(req.query.timeoutMs),
    });
    if (res.closed) return;
    res.json(
      taskId !== undefined && "message" in result
        ? { ...result, message: service.attachments.forBot(result.message) }
        : result,
    );
  });

  app.post("/api/chats/:id/stop", (req, res) => {
    res.status(202).json(chatService().stopChat(req.params.id));
  });

  app.post("/api/chats/:id/say", async (req, res) => {
    const { taskId, content } = parseBody(sayBody, req.body ?? {}, "{ taskId, content }");
    await chatService().say(req.params.id, taskId, content);
    res.status(202).json({});
  });

  app.post("/api/chats/:id/done", async (req, res) => {
    const { taskId } = parseBody(doneBody, req.body ?? {}, "{ taskId }");
    res.json(
      await chatService().done(req.params.id, taskId, (finish) => afterResponse(res, finish)),
    );
  });

  app.post("/api/chats/:id/tools", async (req, res) => {
    const { taskId, tool, input } = parseBody(toolBody, req.body ?? {}, "{ taskId, tool, input }");
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), DEFAULT_WAIT_TIMEOUT_MS);
    let started;
    try {
      started = await chatService().runTool(req.params.id, taskId, tool, input, controller.signal);
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) return;
    res.status("workflowId" in started || started.status === "pending" ? 202 : 200).json(started);
  });

  // The definition side of the board: the tasks a run can be a run of.
  // `/api/tasks` only knows dispatches, so a task that has never been dispatched
  // is invisible there. A dashboard listing the available tasks reads this.
  app.get("/api/task-types", (_req, res) => {
    res.json({ taskTypes });
  });

  app.get("/api/tasks", (req, res) => {
    res.json({ tasks: taskService.list(taskQuery(req.query)) });
  });

  // Long poll for work, like the outcome wait below: 204 means "ask again", so a
  // worker loop blocks here instead of listing the board on a timer. `timeoutMs`
  // is the CLI's own parameter, kept out of the filters the rest of the query is.
  app.get("/api/tasks/wait", async (req, res) => {
    const { timeoutMs, ...filters } = req.query;
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    let task;
    try {
      task = await taskService.waitForPending(taskQuery(filters), {
        signal: controller.signal,
        timeoutMs: waitTimeout(timeoutMs),
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      throw err;
    }

    if (task === undefined) res.status(204).end();
    else res.json({ task });
  });

  app.get("/api/tasks/:id", (req, res) => {
    res.json({ task: taskService.get(taskIdParam(req)) });
  });

  app.post("/api/tasks/claim", async (req, res) => {
    const body = parseBody(claimBody, req.body ?? {}, "{ taskId?, type?, filters? }");
    res.json(
      await taskService.claim({
        taskId: body.taskId,
        type: body.type,
        origin: body.origin,
        strictFilters: body.filters?.strict,
        lenientFilters: body.filters?.lenient,
      }),
    );
  });

  // What a claim of this task would tell its worker, for a reader that is not
  // claiming it. Run here rather than in the browser: only this process has the
  // task definitions a prompt is written in.
  // `null`, not a missing key, for a task type that defines no prompt: a reader
  // has to be able to tell "nothing to say" from a response it failed to parse.
  app.get("/api/tasks/:id/prompt", (req, res) => {
    res.json({ prompt: taskService.promptOf(taskIdParam(req)) ?? null });
  });

  // Long poll. 204 means "ask again", not "no such outcome": the client re-enters
  // and a completion that lands in between is still waiting for it.
  app.get("/api/tasks/:id/wait", async (req, res) => {
    const requested = waitTimeout(req.query.timeoutMs);
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    let result;
    try {
      result = await taskService.waitForOutcome(taskIdParam(req), {
        signal: controller.signal,
        timeoutMs: requested,
      });
    } catch (err) {
      // The client hung up: the waiter is already released, and there is nobody
      // left to send a status to.
      if (controller.signal.aborted) return;
      throw err;
    }

    if (result.status === "timeout") res.status(204).end();
    else res.json(result);
  });

  app.post("/api/tasks/:id/success", (req, res) => complete(req, res, "success"));
  app.post("/api/tasks/:id/fail", (req, res) => complete(req, res, "fail"));

  // Which tasks have a recorded log, most recent first. `?task=` narrows by task
  // id substring server-side: the answer is capped, so a filter has to reach the
  // whole table rather than what one page of it happened to hold.
  app.get("/api/logs", async (req, res) => {
    const taskId = typeof req.query.task === "string" ? req.query.task : undefined;
    res.json({ logs: (await taskLogs?.index(taskId)) ?? [] });
  });

  // Timestamped diagnostics for the dashboard timeline. Keep the existing
  // joined-output endpoint unchanged for CLI and terminal readers.
  app.get("/api/logs/entries", async (req, res) => {
    const parsed = logEntriesQuery.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "invalid_log_query",
        "Use one bigint cursor, before or after, and optional task IDs.",
      );
    }
    const { before, after, task } = parsed.data;
    const page = await taskLogs?.entries?.({
      before,
      after,
      taskIds: typeof task === "string" ? [task] : task,
    });
    res.json({
      ...(page ?? { entries: [], hasMore: false }),
      available: taskLogs?.entries !== undefined,
    });
  });

  // Everything the run working this task wrote, in the chunks it was written
  // in. Served per task because it outlives the run: after a restart the PTY
  // and its scrollback are gone, and this is what is left of them. Output still
  // buffered in the recorder is not here yet. A read racing a live run trails
  // it by a flush, and that run has a terminal to watch instead.
  app.get("/api/tasks/:id/logs", async (req, res) => {
    res.json({ chunks: (await taskLogs?.read(taskIdParam(req))) ?? [] });
  });

  async function complete(req: Request, res: Response, kind: "success" | "fail") {
    const { data } = parseBody(completionBody, req.body ?? {}, "{ data? }");
    const taskId = taskIdParam(req);
    const completed =
      kind === "success"
        ? await taskService.succeed(taskId, data ?? {})
        : await taskService.fail(taskId, data ?? {});
    const reported = reportCompletion(
      taskId,
      kind === "success" ? "succeeded" : "failed",
      completed,
      (workflowId) => workflowRouter?.isLive(workflowId) ?? false,
    );
    res.json({ orphaned: reported.orphaned });
  }

  // Express would answer an unrouted path with HTML; every client here reads JSON.
  app.use((req: Request, res: Response) => {
    sendError(res, new HttpError(404, "not_found", `No route for ${req.method} ${req.path}.`));
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const httpError = asHttpError(err);
    if (httpError.status >= 500) {
      warn(`${req.method} ${req.path} failed: ${reason(err)}`);
    }
    if (httpError.code === "invalid_upload" && !req.complete) {
      res.setHeader("Connection", "close");
      res.once("finish", () => req.destroy());
    }
    sendError(res, httpError);
  });

  const server = createServer(app);

  // The bot session and step hosts' terminals. A real PTY reachable over HTTP is arbitrary
  // command execution as whoever ran `stelis start`, and a WebSocket upgrade is
  // not subject to CORS, since `allowLoopbackOrigins` is express middleware and never
  // runs for one, so the origin is checked here, before the socket is accepted.
  // A missing origin is refused too: nothing legitimate reaches this endpoint
  // without one, unlike the HTTP path where it means a non-browser client.
  const terminals = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const origin = req.headers.origin;
    if (origin === undefined || !isLoopbackOrigin(origin)) {
      refuseUpgrade(socket, "403 Forbidden");
      return;
    }
    const taskId = terminalTaskId(req.url ?? "");
    if (taskId === undefined || sessions === undefined || !sessions.has(taskId)) {
      refuseUpgrade(socket, "404 Not Found");
      return;
    }
    terminals.handleUpgrade(req, socket, head, (ws) => attachTerminal(ws, taskId, sessions));
  });

  // Scrollback first, then live output; the client sends keystrokes and its
  // size back as JSON. The socket outlives the run's process: what an exited
  // run wrote stays readable on it.
  function attachTerminal(ws: WebSocket, name: string, host: TerminalHost): void {
    for (const chunk of host.scrollback(name)) ws.send(chunk);
    // No backpressure: a slow client buffers in ws. Drop it via bufferedAmount
    // if terminal output ever outruns a local browser.
    const unsubscribe = host.subscribe(name, (chunk) => ws.send(chunk));
    ws.on("close", unsubscribe);
    // A socket error surfaces as `close` too; the handler only has to exist so
    // it does not take the process down.
    ws.on("error", () => {});
    ws.on("message", (raw) => {
      const message = parseTerminalMessage(raw);
      if (message === undefined) return;
      if (message.type === "input") host.input(name, message.data);
      else host.resize(name, message.cols, message.rows);
    });
  }

  return {
    async listen(port = 0) {
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, HOST, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      return (server.address() as AddressInfo).port;
    },

    // Safe to call twice: shutdown can be re-entered (a second interrupt), and a
    // server that is already down is closed enough.
    async close() {
      for (const controller of streams) controller.abort();
      await mcp.close();
      for (const client of terminals.clients) client.terminate();
      const closed = new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err && (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING") {
            reject(err);
          } else {
            resolve();
          }
        });
      });
      // Destroys every socket, in-flight requests included: an ended SSE response
      // otherwise holds `close()` open for the whole keep-alive timeout.
      // An already-committed POST reads to its client as a retryable network
      // failure; an idempotency key on append would allow the gentler
      // `closeIdleConnections()` instead.
      server.closeAllConnections();
      await closed;
    },
  };
}

// A refused upgrade is answered on the raw socket: no request ever reaches
// express, so there is no `Response` to send an error through.
function refuseUpgrade(socket: Duplex, statusLine: string): void {
  socket.write(`HTTP/1.1 ${statusLine}\r\nconnection: close\r\n\r\n`);
  socket.destroy();
}

// Which run's terminal an upgrade addresses.
const TERMINAL_PATH = /^\/api\/runs\/([^/?#]+)\/terminal$/;

function terminalTaskId(url: string): string | undefined {
  const match = TERMINAL_PATH.exec(url);
  if (match === null) return undefined;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
}

function refusedReopen(refusal: ReopenRefusal): HttpError {
  switch (refusal) {
    case "unknown-task":
      return new HttpError(404, "unknown_task", "No run with this task id.");
    case "not-declared":
      return new HttpError(404, "not_reopenable", 'No "reopen" command is held for this run.');
    case "not-finished":
      return new HttpError(
        409,
        "run_not_finished",
        "The run has not reached an outcome; reopen is for finished runs.",
      );
    case "already-open":
      return new HttpError(409, "terminal_open", "This run's terminal is already open.");
    case "unavailable":
      return new HttpError(503, "shutting_down", "The step host is shutting down.");
  }
}

// A frame that is not valid JSON in the declared shape is dropped: it came off
// an open socket, and a 400 has nowhere to go.
function parseTerminalMessage(raw: unknown): z.infer<typeof terminalMessage> | undefined {
  let body: unknown;
  try {
    body = JSON.parse(String(raw));
  } catch {
    return undefined;
  }
  const parsed = terminalMessage.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}

function parseBody<T extends z.ZodType>(schema: T, body: unknown, shape: string): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(400, "invalid_body", `Request body must be ${shape}.`, parsed.error.issues);
  }
  return parsed.data as z.infer<T>;
}

function parseQuery<T extends z.ZodType>(schema: T, query: unknown): z.infer<T> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "query");
    throw new HttpError(
      400,
      `invalid_${field}`,
      `Query parameter \`${field}\` is invalid.`,
      parsed.error.issues,
    );
  }
  return parsed.data as z.infer<T>;
}

function matchesPayload(payload: unknown, filters: Record<string, string>): boolean {
  const fields = Object.entries(filters);
  if (fields.length === 0) return true;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return fields.every(([field, value]) => record[field] === value);
}

function taskIdParam(req: Request): string {
  return req.params.id as string;
}

// `?type=` and `?strict=` are the query's own parameters; every other one is a
// filter on task input. Fields named by `strict`, repeated once per field because
// a field name may contain any delimiter a single value would be split on, must
// be declared with the value given, the rest only must not contradict it: the
// same split a claim sends as `filters.strict` / `filters.lenient`, so a list and
// a claim select alike.
//
// Query filters compare as strings, so `?n=1` never matches a numeric input
// field; claim's JSON body is the typed alternative.
function taskQuery(query: Request["query"]): TaskQuery {
  const { type, strict, ...rest } = query;
  const strictFields = new Set(many(strict, { splitCommas: false }));
  const strictFilters: Record<string, unknown> = {};
  const lenientFilters: Record<string, unknown> = {};
  for (const [field, raw] of Object.entries(rest)) {
    const value = single(raw);
    if (value === undefined) continue;
    if (strictFields.has(field)) strictFilters[field] = value;
    else lenientFilters[field] = value;
  }
  return {
    type: single(type),
    strictFilters,
    lenientFilters: Object.keys(lenientFilters).length > 0 ? lenientFilters : undefined,
  };
}

function optionalEnum<T extends z.ZodEnum>(
  schema: T,
  raw: unknown,
  name: string,
): z.infer<T> | undefined {
  const value = single(raw);
  if (value === undefined) return undefined;
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(
      400,
      `invalid_${name}`,
      `Query parameter \`${name}\` takes ${schema.options.map((option) => `"${String(option)}"`).join(" or ")}, not "${value}".`,
    );
  }
  return parsed.data as z.infer<T>;
}

// A repeated query parameter arrives as an array; the last one wins, as it would
// in a shell.
function single(value: unknown): string | undefined {
  if (Array.isArray(value)) return single(value.at(-1));
  return typeof value === "string" ? value : undefined;
}

function many(value: unknown, { splitCommas = true } = {}): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .filter((entry): entry is string => typeof entry === "string")
    .flatMap((entry) => (splitCommas ? entry.split(",") : [entry]))
    .filter((entry) => entry !== "");
}

function awaitFlag(value: unknown): boolean {
  const flag = single(value);
  if (flag === undefined) return false;
  if (flag === "1" || flag === "true") return true;
  throw new HttpError(400, "invalid_await", "Query parameter `await` is `1` or `true`.");
}

// Capped here rather than at each caller: no client may hold a connection for
// longer than the default, whatever it asks for.
function waitTimeout(value: unknown): number {
  if (value === undefined) return DEFAULT_WAIT_TIMEOUT_MS;
  const parsed = position(single(value));
  if (parsed === undefined) {
    throw new HttpError(
      400,
      "invalid_timeout",
      "Query parameter `timeoutMs` must be a non-negative integer.",
    );
  }
  return Math.min(parsed, DEFAULT_WAIT_TIMEOUT_MS);
}

function sendError(res: Response, err: HttpError): void {
  // A handler that already started writing (a stream that failed mid-flight) can
  // only be cut off; the status is long gone.
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  res.status(err.status).json({
    error: { code: err.code, message: err.message, details: err.details },
  });
}

// Body-parser failures arrive as generic errors carrying a status and a `type`;
// they are the client's fault, not a 500.
function asHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof DynamicBotError) {
    return new HttpError(err.status, err.code, err.message, err.details);
  }
  // Nothing matched the claim. Its own code, because a CLI reports "no work" as
  // an exit status rather than as an error.
  if (err instanceof NoPendingTask) {
    return new HttpError(404, "no_pending_task", err.message);
  }
  if (err instanceof UnknownTask) return new HttpError(404, "unknown_task", err.message);
  if (err instanceof UnknownBot) return new HttpError(404, "unknown_bot", err.message);
  if (err instanceof UnknownChat) return new HttpError(404, "unknown_chat", err.message);
  if (err instanceof ChatNotReady) return new HttpError(503, "chat_not_ready", err.message);
  if (err instanceof UnknownWorkflow) return new HttpError(404, "unknown_workflow", err.message);
  if (err instanceof UnknownTool) return new HttpError(404, "unknown_tool", err.message);
  if (err instanceof NotAChatSession) return new HttpError(409, "not_a_session", err.message);
  // The command was not sent, so the session corrects the input and tries again.
  if (err instanceof ToolInputError) {
    return new HttpError(400, "invalid_tool_input", err.message, err.issues);
  }
  if (err instanceof TaskAlreadyTerminal) {
    return new HttpError(409, "task_already_terminal", err.message);
  }
  // The project's bug, not the caller's, so the message says which task
  // definition to go and fix rather than the nothing a generic 500 would say.
  if (err instanceof PromptRenderError) {
    return new HttpError(500, "prompt_render_failed", err.message);
  }
  // The task is untouched, so the caller can correct the data and retry, which
  // is what the issues are returned for.
  if (err instanceof CompletionValidationError) {
    return new HttpError(400, "invalid_completion_data", err.message, err.issues);
  }
  const message = reason(err);
  const type = (err as { type?: string }).type;
  if (type === "entity.too.large") {
    return new HttpError(413, "body_too_large", `Request body exceeds ${MAX_BODY_SIZE}.`);
  }
  if (type === "entity.parse.failed") {
    return new HttpError(400, "invalid_json", `Request body is not valid JSON: ${message}`);
  }
  // The cause of a 500 goes to the warning hook, not to the caller: it is a
  // database error as often as not, and those quote credentials and SQL.
  return new HttpError(500, "internal", "The request failed.");
}

// Read on request rather than at import: a bundled build, or any layout that does
// not keep this file one level below package.json, must not fail to load the
// library over a version string.
function packageVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    return pkg.version;
  } catch {
    return "unknown";
  }
}

// An unparseable `?from` is an error, not an absent cursor: silently replaying the
// whole log is the opposite of what a client with a bad cursor wants. Express
// hands over an array when the parameter is repeated.
function fromQuery(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  const parsed = position(value);
  if (parsed === undefined) {
    throw new HttpError(400, "invalid_from", "Query parameter `from` must be a log position.");
  }
  return parsed;
}

function position(value: unknown): number | undefined {
  if (typeof value !== "string" || value === "") return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
