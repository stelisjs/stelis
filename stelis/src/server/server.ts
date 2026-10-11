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
import type { RunLogSummary, RunLogQuery, RunLogPage } from "../logs/run-log-store.js";
import type { ReopenRefusal, SessionHealth } from "../runs/terminal.js";
import {
  CompletionValidationError,
  HttpError,
  ChatNotReady,
  NotAChatSession,
  RunAlreadyTerminal,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownRun,
  UnknownTool,
  UnknownWorkflow,
} from "../runs/errors.js";
import type { ChatService } from "../bots/chat-service.js";
import { DynamicBotError } from "../bots/dynamic-bot-registry.js";
import {
  EVENT_KINDS,
  isReservedEventName,
  type Envelope,
  type EventKind,
  type EventRegistry,
  type PendingEvent,
} from "../event-store/event.js";
import type { CommandOutcome, CommandRegistry, PendingCommand } from "../event-store/command.js";
import type { WorkflowRouter } from "../runs/workflow-router.js";
import { HANDLER_ORIGIN_PREFIX, workflowNameFromOrigin } from "../runs/workflow.js";
import type { WarningHook } from "../runs/run-board.js";
import { SSE_CAUGHT_UP } from "../client/sse.js";
import type { RunService } from "../runs/run-service.js";
import { reportCompletion } from "../runs/completion-report.js";
import { inspectInputSchema, type JsonSchema } from "../runs/schema-inspection.js";
import { afterResponse } from "./after-response.js";
import { createStelisMcpEndpoint } from "../mcp/server.js";
import { runProjectTool, validateMcpTools, type StelisMcpConfig } from "../mcp/project-tools.js";
import { reason } from "../client/http.js";
import type { PluginOptions } from "../config/plugin-options.js";
import type { PluginSettings } from "../config/plugin-settings.js";
import type { TriggerTemplate } from "../stelisEvents.js";
import type { TriggerList } from "../triggers/trigger-registry.js";

const LOOPBACK_HOST = "127.0.0.1";

const DEFAULT_HEARTBEAT_MS = 15_000;

const DEFAULT_ORIGIN = "http";

const ALLOWED_ORIGIN_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const UNPREFLIGHTED_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function allowLoopbackOrigins(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (origin === undefined) {
    next();
    return;
  }
  if (!isLoopbackOrigin(origin)) {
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
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "origin");

  if (req.method === "OPTIONS") {
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, OPTIONS");
    res.setHeader(
      "access-control-allow-headers",
      [
        "content-type",
        "last-event-id",
        "mcp-protocol-version",
        "mcp-method",
        "mcp-name",
        "mcp-param-runid",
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

const MAX_BODY_SIZE = "1mb";

const DEFAULT_WAIT_TIMEOUT_MS = 25_000;

const emitBody = z.object({
  type: z.string(),
  payload: z.unknown(),
  origin: z.string().optional(),
  runId: z.string().optional(),
  correlationId: z.string().optional(),
});

const emitBatchBody = z.array(emitBody);

const EMIT_SHAPE = "{ type, payload, origin?, runId?, correlationId? }";

type RunLineage = Pick<z.infer<typeof emitBody>, "runId" | "correlationId">;

function runOf({ runId, correlationId }: RunLineage): RunLineage {
  return { runId, correlationId };
}

function namesRun(run: RunLineage): boolean {
  return Object.values(run).some((field) => field !== undefined);
}

function describeRun({ runId, correlationId }: RunLineage): string {
  return [
    runId === undefined ? undefined : `run "${runId}"`,
    correlationId === undefined ? undefined : `correlation "${correlationId}"`,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
}

const completionBody = z.object({ data: z.record(z.string(), z.unknown()).optional() });

const chatMessageBody = z.object({ content: z.string() });
const sayBody = z.strictObject({ runId: z.string().min(1), content: z.string() });
const doneBody = z.strictObject({ runId: z.string().min(1) });
const toolBody = z.object({
  runId: z.string().min(1),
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
  .regex(/^[0-9]+$/, { abort: true })
  .refine((value) => BigInt(value) <= 9223372036854775807n);

const logEntriesQuery = z
  .object({
    before: logCursor.optional(),
    after: logCursor.optional(),
    run: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .refine((value) => value.before === undefined || value.after === undefined);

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

const terminalMessage = z.union([
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({ type: z.literal("resize"), cols: z.number(), rows: z.number() }),
]);

export interface TerminalHost {
  has(name: string): boolean;
  scrollback(name: string): readonly string[];
  subscribe(name: string, listener: (chunk: string) => void): () => void;
  input(name: string, data: string): void;
  resize(name: string, cols: number, rows: number): void;
}

export interface SessionTerminals extends TerminalHost {
  snapshot(): SessionHealth[];
  onChange(listener: () => void): () => void;
}

export interface SessionReopens {
  reopen(runId: string): ReopenRefusal | undefined;
}

export interface RunLogReads {
  index(runId?: string): Promise<readonly RunLogSummary[]>;
  entries?(query?: RunLogQuery): Promise<RunLogPage>;
  read(runId: string): Promise<readonly string[]>;
}

export interface TriggerStore {
  snapshot(): TriggerList;
  save(input: unknown): Promise<TriggerList>;
}

export interface StelisServerOptions {
  pluginSettings?: PluginSettings;
  pluginOptions?: PluginOptions;
  log: EventLog;
  events: EventRegistry;
  triggerTemplates?: readonly TriggerTemplate[];
  triggers?: TriggerStore;
  commands?: CommandRegistry;
  mcp?: StelisMcpConfig;
  workflowRouter?: WorkflowRouter;
  emitFromUi?: boolean;
  runService: RunService;
  sessions?: SessionTerminals;
  reopens?: SessionReopens;
  runLogs?: RunLogReads;
  chats?: ChatService;
  heartbeatMs?: number;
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
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * The Stelis HTTP API: generic validated emit, the SSE event firehose, the
 * workflow snapshot, and the run endpoints used by scripts and operators. No
 * auth: v0 is a localhost tool.
 */
export function createStelisServer(options: StelisServerOptions): StelisServer {
  const { log, events, workflowRouter, runService, sessions, reopens, runLogs, chats } = options;
  const commands = options.commands ?? new Map();
  const emitFromUi = options.emitFromUi ?? true;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const warn = options.warn ?? (() => {});

  const streams = new Set<AbortController>();

  function validateAgainst(
    registry: ReadonlyMap<string, { schema: z.ZodType }>,
    noun: EventKind,
    body: z.infer<typeof emitBody>,
    at?: number,
  ): { type: string; payload: unknown } {
    const { type, payload } = body;
    const where = at === undefined ? "" : ` at index ${at}`;
    const Noun = noun === "event" ? "Event" : "Command";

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

  async function stream(req: Request, res: Response): Promise<void> {
    const fromPosition = fromQuery(req.query.from) ?? position(req.header("last-event-id")) ?? 0;

    const controller = new AbortController();
    streams.add(controller);
    res.on("close", () => controller.abort());
    res.on("error", () => controller.abort());

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });
    res.flushHeaders();

    const heartbeat = setInterval(() => res.write(": ping\n\n"), heartbeatMs);
    try {
      for await (const event of log.readThenLive({
        fromPosition,
        kinds: kindsOf(req.query.kinds),
        signal: controller.signal,
        onCaughtUp: () => res.write(`event: ${SSE_CAUGHT_UP}\ndata: {}\n\n`),
      })) {
        const frame = `id: ${event.position}\ndata: ${JSON.stringify(event)}\n\n`;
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

  function terminalStream(_req: Request, res: Response): void {
    const controller = new AbortController();
    streams.add(controller);
    res.on("close", () => controller.abort());
    res.on("error", () => controller.abort());

    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache",
      connection: "keep-alive",
    });

    let queued = false;
    const send = () => {
      queued = false;
      if (controller.signal.aborted) return;
      res.write(`data: ${JSON.stringify({ terminals: sessions?.snapshot() ?? [] })}\n\n`);
    };
    const unsubscribe = sessions?.onChange(() => {
      if (queued) return;
      queued = true;
      queueMicrotask(send);
    });
    const heartbeat = setInterval(() => res.write(": ping\n\n"), heartbeatMs);
    send();

    controller.signal.addEventListener(
      "abort",
      () => {
        clearInterval(heartbeat);
        unsubscribe?.();
        streams.delete(controller);
        if (!res.writableEnded) res.end();
      },
      { once: true },
    );
  }

  const app = express();
  const version = packageVersion();
  validateMcpTools(options.mcp?.tools ?? []);
  const mcp = createStelisMcpEndpoint({
    mcp: options.mcp,
    runProjectTool: (tool, input, signal, runId) => {
      if (workflowRouter === undefined)
        throw new Error("This server has no command router for MCP tools.");
      return runProjectTool(tool, input, log, workflowRouter, { origin: "mcp", runId }, signal);
    },
    runService,
    version,
    isWorkflowLive: (workflowId) => workflowRouter?.isLive(workflowId) ?? false,
    chats,
    warn,
  });
  app.use(allowLoopbackOrigins);
  app.all("/mcp", express.raw({ limit: MAX_BODY_SIZE, type: "application/json" }), (req, res) =>
    mcp.handle(req, res),
  );
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  app.use("/api", (_req, res, next) => {
    res.setHeader("cache-control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version });
  });

  app.post("/api/events", async (req, res) => {
    const fromBrowser = req.headers.origin !== undefined;
    if (!emitFromUi && fromBrowser) {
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
    const matches = eventMatcher(
      single(causationId),
      single(streamId),
      single(origin),
      payloadFilters(rest),
    );

    const collected = [];
    for await (const event of log.read({
      fromPosition: from ?? 0,
      types: typeList.length > 0 ? typeList : undefined,
      kinds: kindsOf(kinds),
      correlationId: single(correlationId),
    })) {
      if (!matches(event)) continue;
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

  app.get("/api/terminals", (_req, res) => {
    res.json({ terminals: sessions?.snapshot() ?? [] });
  });

  app.get("/api/terminals/stream", terminalStream);

  app.post("/api/runs/:runId/reopen", (req, res) => {
    const runId = req.params.runId;
    const refusal = reopens === undefined ? "not-declared" : reopens.reopen(runId);
    if (refusal !== undefined) throw refusedReopen(refusal);
    res.status(201).json({});
  });

  app.get("/api/workflows", (_req, res) => {
    res.json({
      workflows: workflowRouter?.snapshot() ?? [],
      definitions: workflowRouter?.definitions() ?? [],
    });
  });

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

  app.get("/api/chats/:id/wait", async (req, res) => {
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const service = chatService();
    const runId = single(req.query.runId);
    const result = await service.wait(req.params.id, {
      after: single(req.query.after),
      from: optionalEnum(messageSide, req.query.from, "from"),
      runId,
      status: optionalEnum(chatStatus, req.query.status, "status"),
      signal: controller.signal,
      timeoutMs: waitTimeout(req.query.timeoutMs),
    });
    if (res.closed) return;
    res.json(
      runId !== undefined && "message" in result
        ? { ...result, message: service.attachments.forBot(result.message) }
        : result,
    );
  });

  app.post("/api/chats/:id/stop", (req, res) => {
    res.status(202).json(chatService().stopChat(req.params.id));
  });

  app.post("/api/chats/:id/say", async (req, res) => {
    const { runId, content } = parseBody(sayBody, req.body ?? {}, "{ runId, content }");
    await chatService().say(req.params.id, runId, content);
    res.status(202).json({});
  });

  app.post("/api/chats/:id/done", async (req, res) => {
    const { runId } = parseBody(doneBody, req.body ?? {}, "{ runId }");
    res.json(
      await chatService().done(req.params.id, runId, (finish) => afterResponse(res, finish)),
    );
  });

  app.post("/api/chats/:id/tools", async (req, res) => {
    const { runId, tool, input } = parseBody(toolBody, req.body ?? {}, "{ runId, tool, input }");
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const timer = setTimeout(() => controller.abort(), DEFAULT_WAIT_TIMEOUT_MS);
    let started;
    try {
      started = await chatService().runTool(req.params.id, runId, tool, input, controller.signal);
    } finally {
      clearTimeout(timer);
    }
    if (res.closed) return;
    res.status("workflowId" in started || started.status === "pending" ? 202 : 200).json(started);
  });

  app.get("/api/runs", (req, res) => {
    res.json({ runs: runService.list(single(req.query.type)) });
  });

  app.get("/api/runs/:id", (req, res) => {
    res.json({ run: runService.get(runIdParam(req)) });
  });

  app.get("/api/runs/:id/wait", async (req, res) => {
    const requested = waitTimeout(req.query.timeoutMs);
    const controller = new AbortController();
    res.on("close", () => controller.abort());

    let result;
    try {
      result = await runService.waitForOutcome(runIdParam(req), {
        signal: controller.signal,
        timeoutMs: requested,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      throw err;
    }

    if (result.status === "timeout") res.status(204).end();
    else res.json(result);
  });

  app.post("/api/runs/:id/success", (req, res) => complete(req, res, "success"));
  app.post("/api/runs/:id/fail", (req, res) => complete(req, res, "fail"));

  app.get("/api/logs", async (req, res) => {
    const runId = typeof req.query.run === "string" ? req.query.run : undefined;
    res.json({ logs: (await runLogs?.index(runId)) ?? [] });
  });

  app.get("/api/logs/entries", async (req, res) => {
    const parsed = logEntriesQuery.safeParse(req.query);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "invalid_log_query",
        "Use one bigint cursor, before or after, and optional run IDs.",
      );
    }
    const { before, after, run } = parsed.data;
    const page = await runLogs?.entries?.({
      before,
      after,
      runIds: typeof run === "string" ? [run] : run,
    });
    res.json({
      ...(page ?? { entries: [], hasMore: false }),
      available: runLogs?.entries !== undefined,
    });
  });

  app.get("/api/runs/:id/logs", async (req, res) => {
    res.json({ chunks: (await runLogs?.read(runIdParam(req))) ?? [] });
  });

  async function complete(req: Request, res: Response, kind: "success" | "fail") {
    const { data } = parseBody(completionBody, req.body ?? {}, "{ data? }");
    const runId = runIdParam(req);
    const completed =
      kind === "success"
        ? await runService.succeed(runId, data ?? {})
        : await runService.fail(runId, data ?? {});
    const reported = reportCompletion(
      runId,
      kind === "success" ? "succeeded" : "failed",
      completed,
      (workflowId) => workflowRouter?.isLive(workflowId) ?? false,
    );
    res.json({ orphaned: reported.orphaned });
  }

  app.use((req: Request, res: Response) => {
    sendError(res, new HttpError(404, "not_found", `No route for ${req.method} ${req.path}.`));
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    void next;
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

  const terminals = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const origin = req.headers.origin;
    if (origin === undefined || !isLoopbackOrigin(origin)) {
      refuseUpgrade(socket, "403 Forbidden");
      return;
    }
    const runId = terminalRunId(req.url ?? "");
    if (runId === undefined || sessions === undefined || !sessions.has(runId)) {
      refuseUpgrade(socket, "404 Not Found");
      return;
    }
    terminals.handleUpgrade(req, socket, head, (ws) => attachTerminal(ws, runId, sessions));
  });

  function attachTerminal(ws: WebSocket, name: string, host: TerminalHost): void {
    for (const chunk of host.scrollback(name)) ws.send(chunk);
    const unsubscribe = host.subscribe(name, (chunk) => ws.send(chunk));
    ws.on("close", unsubscribe);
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
        server.listen(port, LOOPBACK_HOST, () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      return (server.address() as AddressInfo).port;
    },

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
      server.closeAllConnections();
      await closed;
    },
  };
}

function refuseUpgrade(socket: Duplex, statusLine: string): void {
  socket.write(`HTTP/1.1 ${statusLine}\r\nconnection: close\r\n\r\n`);
  socket.destroy();
}

const TERMINAL_PATH = /^\/api\/runs\/([^/?#]+)\/terminal$/;

function terminalRunId(url: string): string | undefined {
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
    case "unknown-run":
      return new HttpError(404, "unknown_run", "No run with this run id.");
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

function payloadFilters(raw: Record<string, unknown>): Record<string, string> {
  const filters: Record<string, string> = {};
  for (const [field, rawValue] of Object.entries(raw)) {
    const value = single(rawValue);
    if (value !== undefined) filters[field] = value;
  }
  return filters;
}

function eventMatcher(
  causationId: string | undefined,
  streamId: string | undefined,
  origin: string | undefined,
  filters: Record<string, string>,
): (event: Envelope) => boolean {
  return (event) =>
    (causationId === undefined || event.causationId === causationId) &&
    (streamId === undefined || event.streamId === streamId) &&
    (origin === undefined || event.origin === origin) &&
    matchesPayload(event.payload, filters);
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

function runIdParam(req: Request): string {
  return req.params.id as string;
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

function single(value: unknown): string | undefined {
  if (Array.isArray(value)) return single(value.at(-1));
  return typeof value === "string" ? value : undefined;
}

function many(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .filter((entry): entry is string => typeof entry === "string")
    .flatMap((entry) => entry.split(","))
    .filter((entry) => entry !== "");
}

function awaitFlag(value: unknown): boolean {
  const flag = single(value);
  if (flag === undefined) return false;
  if (flag === "1" || flag === "true") return true;
  throw new HttpError(400, "invalid_await", "Query parameter `await` is `1` or `true`.");
}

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
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  res.status(err.status).json({
    error: { code: err.code, message: err.message, details: err.details },
  });
}

function asHttpError(err: unknown): HttpError {
  if (err instanceof HttpError) return err;
  if (err instanceof DynamicBotError) {
    return new HttpError(err.status, err.code, err.message, err.details);
  }
  if (err instanceof UnknownRun) return new HttpError(404, "unknown_run", err.message);
  if (err instanceof UnknownBot) return new HttpError(404, "unknown_bot", err.message);
  if (err instanceof UnknownChat) return new HttpError(404, "unknown_chat", err.message);
  if (err instanceof ChatNotReady) return new HttpError(503, "chat_not_ready", err.message);
  if (err instanceof UnknownWorkflow) return new HttpError(404, "unknown_workflow", err.message);
  if (err instanceof UnknownTool) return new HttpError(404, "unknown_tool", err.message);
  if (err instanceof NotAChatSession) return new HttpError(409, "not_a_session", err.message);
  if (err instanceof ToolInputError) {
    return new HttpError(400, "invalid_tool_input", err.message, err.issues);
  }
  if (err instanceof RunAlreadyTerminal) {
    return new HttpError(409, "run_already_terminal", err.message);
  }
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
  return new HttpError(500, "internal", "The request failed.");
}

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
