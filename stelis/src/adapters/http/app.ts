import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response, type Router } from "express";
import { DEFAULT_UPLOADS } from "../../core/bots/attachment.js";
import type { ChatService } from "../../core/bots/chat-service.js";
import type { CommandRegistry, QueryRegistry } from "../../core/events/command.js";
import type { EventRegistry } from "../../core/events/event.js";
import type { EventLog } from "../../core/events/event-log.js";
import type { Queries } from "../../core/events/queries.js";
import type { PluginOptions } from "../../core/plugins/plugin-options.js";
import type { PluginSettings } from "../../core/plugins/plugin-settings.js";
import type { RunLogReads } from "../../core/runs/ports.js";
import type { WarningHook } from "../../core/runs/run-board.js";
import type { RunService } from "../../core/runs/run-service.js";
import type { SessionReopens, SessionTerminals } from "../../core/runs/terminals.js";
import type { ReactionRouter } from "../../core/runs/reaction-router.js";
import type { SessionLauncher } from "../../core/sessions/session-launcher.js";
import type { SessionTypeRegistry } from "../../core/sessions/session-type-registry.js";
import { reason } from "../../shared/reason.js";
import { asHttpError, HttpError, MAX_BODY_SIZE, sendError } from "./errors.js";
import { allowLoopbackOrigins } from "./loopback.js";
import type { MultipartLimits } from "./multipart.js";
import { chatRoutes } from "./routes/chats.js";
import { commandRoutes } from "./routes/commands.js";
import { eventRoutes } from "./routes/events.js";
import { logRoutes } from "./routes/logs.js";
import { pluginRoutes } from "./routes/plugins.js";
import { queryRoutes } from "./routes/queries.js";
import { runRoutes } from "./routes/runs.js";
import { registryRoutes } from "./routes/registry.js";
import { processManagerRoutes } from "./routes/process-managers.js";
import { sessionRoutes } from "./routes/sessions.js";
import { SseStreams } from "./sse.js";
import { serveTerminals } from "./terminal-ws.js";

const LOOPBACK_HOST = "127.0.0.1";

const DEFAULT_HEARTBEAT_MS = 15_000;

export interface StelisServerDeps {
  pluginSettings?: PluginSettings;
  pluginOptions?: PluginOptions;
  log: EventLog;
  events: EventRegistry;
  commands?: CommandRegistry;
  queryRegistry?: QueryRegistry;
  queries?: Queries;
  reactions?: ReactionRouter;
  runService: RunService;
  sessions?: SessionTerminals;
  reopens?: SessionReopens;
  runLogs?: RunLogReads;
  chats?: ChatService;
  sessionTypes?: SessionTypeRegistry;
  launcher?: SessionLauncher;
  uploads?: MultipartLimits;
  heartbeatMs?: number;
  warn?: WarningHook;
}

export interface RouteDeps extends StelisServerDeps {
  uploads: MultipartLimits;
  streams: SseStreams;
}

export interface Mount {
  path: string;
  handle(req: Request, res: Response): unknown;
  close(): Promise<void>;
}

export interface StelisServer {
  listen(port?: number): Promise<number>;
  close(): Promise<void>;
}

const ROUTES: readonly ((router: Router, deps: RouteDeps) => void)[] = [
  eventRoutes,
  commandRoutes,
  queryRoutes,
  runRoutes,
  processManagerRoutes,
  pluginRoutes,
  chatRoutes,
  sessionRoutes,
  registryRoutes,
  logRoutes,
];

export function createStelisServer(
  deps: StelisServerDeps,
  mounts: readonly Mount[] = [],
): StelisServer {
  const warn = deps.warn ?? (() => {});
  const streams = new SseStreams(deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS);
  const routeDeps: RouteDeps = { ...deps, uploads: deps.uploads ?? DEFAULT_UPLOADS, streams };
  const version = packageVersion();

  const app = express();
  app.use(allowLoopbackOrigins);
  for (const mount of mounts) {
    app.all(
      mount.path,
      express.raw({ limit: MAX_BODY_SIZE, type: "application/json" }),
      (req, res) => mount.handle(req, res),
    );
  }
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  app.use("/api", (_req, res, next) => {
    res.setHeader("cache-control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version });
  });

  for (const routes of ROUTES) {
    routes(app, routeDeps);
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
  const terminals = serveTerminals(server, deps.sessions);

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
      streams.closeAll();
      for (const mount of mounts) {
        await mount.close();
      }
      terminals.close();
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

export function packageVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(new URL("../../../../package.json", import.meta.url), "utf8"),
    ) as { version: string };
    return pkg.version;
  } catch {
    return "unknown";
  }
}
