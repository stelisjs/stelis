import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import type { EventLog } from "./event-log.js";
import { HttpError } from "./errors.js";
import { isReservedEventName, type EventRegistry } from "./event.js";
import type { PipelineInstance, PipelineRouter } from "./pipeline-router.js";
import { pipelineNameFromOrigin } from "./pipeline.js";
import type { WarningHook } from "./task-board.js";

// Loopback only: the API has no auth, and every event it accepts can spawn a
// pipeline and dispatch work.
const HOST = "127.0.0.1";

// Comment frames keep proxies and idle-socket timeouts from dropping a stream
// that has no events to send.
const DEFAULT_HEARTBEAT_MS = 15_000;

// The origin recorded for an emit that does not name one.
const DEFAULT_ORIGIN = "http";

// Bodies here are hand-written events and task completions; anything larger is a
// mistake or an attack, and buffering it would be unbounded memory.
const MAX_BODY_SIZE = "1mb";

const emitBody = z.object({
  type: z.string(),
  payload: z.unknown(),
  origin: z.string().optional(),
});

export interface OrchidServerOptions {
  log: EventLog;
  // The append registry: `config.events` plus Orchid's own system events.
  events: EventRegistry;
  pipelineRouter: PipelineRouter;
  // Interval between SSE heartbeat comments. Tests shorten it.
  heartbeatMs?: number;
  // Where a request that failed with a 500 reports its real cause, which the
  // response body deliberately withholds. Defaults to a no-op.
  warn?: WarningHook;
}

export interface OrchidServer {
  // Binds the port and resolves with the port actually bound (0 = ephemeral).
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

/**
 * The Orchid HTTP API: generic validated emit, the SSE event firehose, and the
 * pipeline snapshot. No auth — v0 is a localhost tool.
 */
export function createOrchidServer(options: OrchidServerOptions): OrchidServer {
  const { log, events, pipelineRouter } = options;
  const heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
  const warn = options.warn ?? (() => {});

  // One controller per open SSE stream. A stream never ends by itself, so
  // `close()` has to abort them or it would wait forever for the connections.
  const streams = new Set<AbortController>();

  async function emit(body: unknown) {
    const parsed = emitBody.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        "invalid_body",
        "Request body must be { type, payload, origin? }.",
        parsed.error.issues,
      );
    }
    const { type, payload, origin } = parsed.data;

    // System events are never accepted over generic emit: an agent or a UI must
    // not be able to fake a lifecycle transition.
    if (isReservedEventName(type)) {
      throw new HttpError(
        400,
        "reserved_event_type",
        `Event type "${type}" is a system event and cannot be emitted.`,
      );
    }
    // A pipeline origin is the only place a dead instance's name survives in the
    // log, so a caller must not be able to stamp one.
    if (origin !== undefined && pipelineNameFromOrigin(origin) !== undefined) {
      throw new HttpError(
        400,
        "reserved_origin",
        `Origin "${origin}" is reserved for pipeline instances.`,
      );
    }
    const def = events.get(type);
    if (def === undefined) {
      throw new HttpError(
        400,
        "unknown_event_type",
        `Event type "${type}" is not in the registry.`,
      );
    }
    const validated = def.schema.safeParse(payload);
    if (!validated.success) {
      throw new HttpError(
        400,
        "invalid_payload",
        `Invalid payload for event "${type}".`,
        validated.error.issues,
      );
    }

    const [envelope] = await log.append(
      { type, payload: validated.data },
      { origin: origin ?? DEFAULT_ORIGIN },
    );
    return envelope;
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
    // Nothing is written until the first event, which may never come — the
    // client's request only resolves once the headers are out.
    res.flushHeaders();

    const heartbeat = setInterval(() => res.write(": ping\n\n"), heartbeatMs);
    try {
      for await (const event of log.readThenLive({ fromPosition, signal: controller.signal })) {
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
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version: packageVersion() });
  });

  app.post("/api/events", async (req, res) => {
    res.json(await emit(req.body));
  });

  app.get("/api/events/stream", stream);

  // Machine state lives only in the router's memory, never in the log, so the
  // dashboard reads it here rather than folding it.
  app.get("/api/pipelines", (_req, res) => {
    res.json({ pipelines: pipelineRouter.snapshot().map(serialisable) });
  });

  // Express would answer an unrouted path with HTML; every client here reads JSON.
  app.use((req: Request, res: Response) => {
    sendError(res, new HttpError(404, "not_found", `No route for ${req.method} ${req.path}.`));
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const httpError = asHttpError(err);
    if (httpError.status >= 500) {
      warn(`${req.method} ${req.path} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    sendError(res, httpError);
  });

  const server = createServer(app);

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
      // ponytail: a POST that was already committed reads to its client as a
      // network failure it may retry; give append an idempotency key and this can
      // become `closeIdleConnections()`.
      server.closeAllConnections();
      await closed;
    },
  };
}

function sendError(res: Response, err: HttpError): void {
  // A handler that already started writing (a stream that failed mid-flight) can
  // only be cut off — the status is long gone.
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
  const message = err instanceof Error ? err.message : String(err);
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
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    return pkg.version;
  } catch {
    return "unknown";
  }
}

// A context xstate is happy to hold can still be unserialisable — a circular
// reference, a bigint — and one such instance must not fail the whole snapshot.
function serialisable(instance: PipelineInstance): PipelineInstance {
  try {
    JSON.stringify(instance.context);
    return instance;
  } catch {
    return { ...instance, context: "[unserialisable]" };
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
