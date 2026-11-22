import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import express, {
  type NextFunction,
  type Request,
  type RequestHandler,
  type Response,
  type Router,
} from "express";
import { DEFAULT_UPLOADS } from "../../core/bots/definitions/attachment.js";
import type { ChatService } from "../../core/bots/services/chat-service.js";
import type { EventLog } from "../../core/eventsourcing/services/event-log.js";
import type { Queries } from "../../core/eventsourcing/services/queries.js";
import type { Snapshots } from "../../core/eventsourcing/services/snapshots.js";
import type { PluginSettings } from "../../core/plugins/services/plugin-settings.js";
import type { WarningHook } from "../../core/runs/projections/run-fold.js";
import type { RunService } from "../../core/runs/services/run-service.js";
import type { SessionTerminals } from "../../core/runs/services/terminals.js";
import type { ReactionRouter } from "../../core/runs/services/reaction-router.js";
import type { SessionLauncher } from "../../core/sessions/services/session-launcher.js";
import type { SessionTypeRegistry } from "../../core/sessions/services/session-type-registry.js";
import { reason } from "../../shared/reason.js";
import { accessFor, requestAccess, type AccessOptions } from "./access.js";
import { asHttpError, HttpError, MAX_BODY_SIZE, sendError } from "./errors.js";
import type { MultipartLimits } from "./multipart.js";
import { allowedOrigins, allowOrigins } from "./origins.js";
import { chatRoutes } from "./routes/chats.js";
import { commandRoutes } from "./routes/commands.js";
import { eventRoutes } from "./routes/events.js";
import { pluginRoutes } from "./routes/plugins.js";
import { queryRoutes } from "./routes/queries.js";
import { runRoutes } from "./routes/runs.js";
import { processManagerRoutes } from "./routes/process-managers.js";
import { sessionRoutes } from "./routes/sessions.js";
import type { StoreRoutes } from "./store-routes.js";
import { liveStreamSockets } from "./live-stream-ws.js";
import { terminalSockets } from "./terminal-ws.js";
import { serveSockets, type SocketRoute } from "./upgrade.js";

const LOOPBACK_HOST = "127.0.0.1";

const DEFAULT_HEARTBEAT_MS = 15_000;

const MACHINE_PATH = "/api/machine";

export interface StelisServerDeps {
  pluginSettings?: PluginSettings;
  log: EventLog;
  snapshots?: Snapshots;
  roleSnapshots?: ReadonlyMap<string, Snapshots>;
  access?: AccessOptions;
  origins?: readonly string[];
  queries?: Queries;
  reactions?: ReactionRouter;
  runService: RunService;
  sessions?: SessionTerminals;
  chats?: ChatService;
  sessionTypes?: SessionTypeRegistry;
  launcher?: SessionLauncher;
  uploads?: MultipartLimits;
  store?: StoreRoutes;
  heartbeatMs?: number;
  warn?: WarningHook;
}

export interface RouteDeps extends StelisServerDeps {
  uploads: MultipartLimits;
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

type Routes = (router: Router, deps: RouteDeps) => void;

const USER_ROUTES: readonly Routes[] = [
  eventRoutes,
  commandRoutes,
  queryRoutes,
];

const MACHINE_ROUTES: readonly Routes[] = [
  runRoutes,
  processManagerRoutes,
  pluginRoutes,
  chatRoutes,
  sessionRoutes,
];

export function createStelisServer(
  deps: StelisServerDeps,
  mounts: readonly Mount[] = [],
): StelisServer {
  const warn = deps.warn ?? (() => {});
  const routeDeps: RouteDeps = {
    ...deps,
    uploads: deps.uploads ?? DEFAULT_UPLOADS,
  };
  const version = packageVersion();
  const accessOf = requestAccess(deps.access, deps.queries);
  const allowedOrigin = allowedOrigins(deps.origins);

  const app = express();
  app.use(allowOrigins(allowedOrigin));
  app.use("/api", (_req, res, next) => {
    res.setHeader("cache-control", "no-store");
    next();
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, version });
  });
  if (deps.store !== undefined) {
    app.use("/api", deps.store.router);
  }

  app.use(async (req, res, next) => {
    res.locals.access = await accessOf(req);
    next();
  });
  for (const mount of mounts) {
    app.all(
      mount.path,
      fullOnly,
      express.raw({ limit: MAX_BODY_SIZE, type: "application/json" }),
      (req, res) => mount.handle(req, res),
    );
  }
  app.use(express.json({ limit: MAX_BODY_SIZE }));

  for (const routes of USER_ROUTES) {
    routes(app, routeDeps);
  }
  app.use(fullOnly);
  for (const routes of MACHINE_ROUTES) {
    routes(app, routeDeps);
  }

  app.use((req: Request, res: Response) => {
    sendError(
      res,
      new HttpError(
        404,
        "not_found",
        `No route for ${req.method} ${req.path}.`,
      ),
    );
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
  const sockets = serveSockets(server, [
    liveStreamSockets({
      log: deps.log,
      snapshots: deps.snapshots,
      roleSnapshots: deps.roleSnapshots,
      sessions: deps.sessions,
      accessOf,
      allowedOrigin,
      checksTokens: deps.access?.roles !== undefined,
      heartbeatMs: deps.heartbeatMs ?? DEFAULT_HEARTBEAT_MS,
    }),
    terminalSockets(deps.sessions, accessOf, allowedOrigin),
    ...(deps.store === undefined ? [] : [machineRoute(deps.store)]),
  ]);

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
      sockets.close();
      for (const mount of mounts) {
        await mount.close();
      }
      const closed = new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (
            err &&
            (err as NodeJS.ErrnoException).code !== "ERR_SERVER_NOT_RUNNING"
          ) {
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

const fullOnly: RequestHandler = (_req, res, next) => {
  if (accessFor(res).role !== undefined) {
    throw new HttpError(
      403,
      "forbidden",
      "This route is closed to user roles.",
    );
  }
  next();
};

export function packageVersion(): string {
  try {
    const pkg = JSON.parse(
      readFileSync(
        new URL("../../../../package.json", import.meta.url),
        "utf8",
      ),
    ) as { version: string };
    return pkg.version;
  } catch {
    return "unknown";
  }
}

function machineRoute(store: StoreRoutes): SocketRoute {
  return {
    matches: (path) => path === MACHINE_PATH,
    upgrade: (req, socket, head) => store.upgrade(req, socket, head),
    close: () => store.close(),
  };
}
