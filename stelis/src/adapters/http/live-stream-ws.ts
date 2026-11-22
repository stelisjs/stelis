import type { IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { EventKind } from "../../core/eventsourcing/definitions/event.js";
import type { Access } from "../../core/eventsourcing/services/access.js";
import type { EventLog } from "../../core/eventsourcing/services/event-log.js";
import type { Snapshots } from "../../core/eventsourcing/services/snapshots.js";
import type { SessionTerminals } from "../../core/runs/services/terminals.js";
import {
  isTokenProtocol,
  LIVE_STREAM_PATH,
  LIVE_STREAM_PROTOCOL,
  protocolToken,
  type LiveRequest,
} from "../../shared/live-stream.js";
import type { AccessOf } from "./access.js";
import { HttpError } from "./errors.js";
import type { AllowedOrigin } from "./origins.js";
import { fromQuery, kindsOf, single } from "./parse.js";
import { refuseUpgrade, type SocketRoute } from "./upgrade.js";

const HIGH_WATER_BYTES = 1 << 20;

export interface LiveStreamDeps {
  log: EventLog;
  snapshots?: Snapshots;
  roleSnapshots?: ReadonlyMap<string, Snapshots>;
  sessions?: SessionTerminals;
  accessOf: AccessOf;
  allowedOrigin: AllowedOrigin;
  checksTokens: boolean;
  heartbeatMs: number;
}

interface StreamStart {
  position: number;
  states: string;
}

interface StreamQuery {
  resumed?: number;
  kinds?: EventKind[];
  ui?: string;
}

interface StreamPlan {
  fromPosition: number;
  kinds?: EventKind[];
  start?: StreamStart;
}

export function liveStreamSockets(deps: LiveStreamDeps): SocketRoute {
  const sockets = new WebSocketServer({
    noServer: true,
    handleProtocols: (offered) =>
      offered.has(LIVE_STREAM_PROTOCOL) ? LIVE_STREAM_PROTOCOL : false,
  });
  return {
    matches: (path) => path === LIVE_STREAM_PATH,
    async upgrade(req, socket, head) {
      const offered = offeredProtocols(req);
      const tokens = offered.filter(isTokenProtocol);
      const token = tokens.length === 1 ? protocolToken(tokens[0]!) : undefined;
      if (tokens.length > 0 && token === undefined) {
        refuseUpgrade(socket, 401);
        return;
      }
      const origin = req.headers.origin;
      const foreign =
        origin !== undefined && !deps.allowedOrigin(origin, req.headers.host);
      if (foreign && (token === undefined || !deps.checksTokens)) {
        refuseUpgrade(socket, 403);
        return;
      }
      if (token !== undefined) {
        delete req.headers.cookie;
        req.headers.authorization = `Bearer ${token}`;
        req.headers["sec-websocket-protocol"] = offered
          .filter((protocol) => !isTokenProtocol(protocol))
          .join(", ");
      }
      let query: StreamQuery;
      try {
        query = streamQuery(req);
      } catch (error) {
        refuseUpgrade(socket, error instanceof HttpError ? error.status : 400);
        return;
      }
      const access = await deps.accessOf(req).catch(() => undefined);
      if (socket.destroyed) {
        return;
      }
      if (access === undefined) {
        refuseUpgrade(socket, 401);
        return;
      }
      const plan = streamPlan(query, access, deps);
      sockets.handleUpgrade(req, socket, head, (ws) => {
        void stream(ws, access, plan, deps);
      });
    },
    close() {
      for (const client of sockets.clients) {
        client.terminate();
      }
    },
  };
}

function offeredProtocols(req: IncomingMessage): string[] {
  return (req.headers["sec-websocket-protocol"] ?? "")
    .split(",")
    .map((protocol) => protocol.trim())
    .filter((protocol) => protocol !== "");
}

function streamQuery(req: IncomingMessage): StreamQuery {
  const params = new URL(req.url ?? "/", "http://localhost").searchParams;
  return {
    resumed: fromQuery(params.get("from") ?? undefined),
    kinds: kindsOf(params.getAll("kinds")),
    ui: single(params.get("snapshot") ?? undefined),
  };
}

function streamPlan(
  { resumed, kinds, ui }: StreamQuery,
  access: Access,
  deps: LiveStreamDeps,
): StreamPlan {
  const source =
    access.role === undefined
      ? deps.snapshots
      : deps.roleSnapshots?.get(access.role);
  const start =
    resumed === undefined &&
    source !== undefined &&
    ui !== undefined &&
    Object.hasOwn(source.data, ui)
      ? { position: source.position, states: source.data[ui]! }
      : undefined;
  return { fromPosition: start?.position ?? resumed ?? 0, kinds, start };
}

async function stream(
  ws: WebSocket,
  access: Access,
  { fromPosition, kinds, start }: StreamPlan,
  deps: LiveStreamDeps,
): Promise<void> {
  const controller = new AbortController();
  const stopHeartbeat = heartbeat(ws, deps.heartbeatMs);
  let unwatch: (() => void) | undefined;
  ws.on("error", () => {});
  ws.on("close", () => {
    controller.abort();
    stopHeartbeat();
    unwatch?.();
  });
  ws.on("message", (raw) => {
    const request = parseRequest(raw);
    if (request === undefined || access.role !== undefined) {
      return;
    }
    if (!request.watch) {
      unwatch?.();
      unwatch = undefined;
    } else if (unwatch === undefined) {
      unwatch = watchTerminals(ws, deps.sessions);
    }
  });

  try {
    if (start !== undefined) {
      await send(
        ws,
        `{"type":"snapshot","position":${start.position},"states":${start.states}}`,
      );
    }
    for await (const event of deps.log.readThenLive({
      fromPosition,
      kinds,
      signal: controller.signal,
      onCaughtUp: () => ws.send(JSON.stringify({ type: "caught-up" })),
    })) {
      if (access.reads(event)) {
        await send(ws, JSON.stringify({ type: "event", event }));
      }
    }
  } catch {
    ws.close(1011);
  }
}

function watchTerminals(
  ws: WebSocket,
  sessions: SessionTerminals | undefined,
): () => void {
  let queued = false;
  const publish = () => {
    queued = false;
    if (ws.readyState === ws.OPEN) {
      ws.send(
        JSON.stringify({
          type: "terminals",
          terminals: sessions?.snapshot() ?? [],
        }),
      );
    }
  };
  const unsubscribe = sessions?.onChange(() => {
    if (!queued) {
      queued = true;
      queueMicrotask(publish);
    }
  });
  publish();
  return () => unsubscribe?.();
}

function heartbeat(ws: WebSocket, intervalMs: number): () => void {
  let alive = true;
  ws.on("pong", () => {
    alive = true;
  });
  const timer = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }
    alive = false;
    ws.ping();
  }, intervalMs);
  return () => clearInterval(timer);
}

async function send(ws: WebSocket, data: string): Promise<void> {
  if (ws.readyState !== ws.OPEN) {
    return;
  }
  if (ws.bufferedAmount < HIGH_WATER_BYTES) {
    ws.send(data);
    return;
  }
  await new Promise<void>((resolve) => ws.send(data, () => resolve()));
}

function parseRequest(raw: unknown): LiveRequest | undefined {
  try {
    const body = JSON.parse(String(raw)) as Partial<LiveRequest> | null;
    return body?.type === "terminals" && typeof body.watch === "boolean"
      ? { type: "terminals", watch: body.watch }
      : undefined;
  } catch {
    return undefined;
  }
}
