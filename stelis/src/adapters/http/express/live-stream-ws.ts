import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { Snapshots } from "../../../core/eventsourcing/services/snapshots.js";
import type { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import type { SessionTerminals } from "../../../core/runs/services/terminals.js";
import {
  LIVE_STREAM_PATH,
  LIVE_STREAM_PROTOCOL,
} from "../../../shared/live-stream.js";
import type { AccessOf } from "../web/access.js";
import { incomingHeaders } from "./incoming.js";
import {
  admitStream,
  openStream,
  type StreamAdmission,
  type StreamStart,
} from "../web/live-stream.js";
import type { AllowedOrigin } from "../web/origins.js";
import type { TextSocket } from "../web/socket-session.js";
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

export function liveStreamSockets(deps: LiveStreamDeps): SocketRoute {
  const sockets = new WebSocketServer({
    noServer: true,
    handleProtocols: (offered) =>
      offered.has(LIVE_STREAM_PROTOCOL) ? LIVE_STREAM_PROTOCOL : false,
  });
  return {
    matches: (path) => path === LIVE_STREAM_PATH,
    async upgrade(req, socket: Duplex, head) {
      const admitted = await admitStream(
        new Request(
          `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`,
          {
            headers: incomingHeaders(req.headers),
          },
        ),
        deps,
      );
      if (socket.destroyed) {
        return;
      }
      if (admitted instanceof Response) {
        refuseUpgrade(socket, admitted.status);
        return;
      }
      const start = snapshotStart(admitted.admission, deps);
      sockets.handleUpgrade(req, socket, head, (ws) => {
        const stopHeartbeat = heartbeat(ws, deps.heartbeatMs);
        const session = openStream(nodeSocket(ws), admitted.admission, {
          log: deps.log,
          access: admitted.access,
          ...(start === undefined ? {} : { start }),
          ...(deps.sessions === undefined ? {} : { sessions: deps.sessions }),
        });
        ws.on("error", () => {});
        ws.on("message", (raw) => session.message(String(raw)));
        ws.on("close", (code) => {
          stopHeartbeat();
          session.closed(code);
        });
      });
    },
    close() {
      for (const client of sockets.clients) {
        client.terminate();
      }
    },
  };
}

function snapshotStart(
  { role, snapshot }: StreamAdmission,
  deps: LiveStreamDeps,
): StreamStart | undefined {
  const source =
    role === undefined ? deps.snapshots : deps.roleSnapshots?.get(role);
  return snapshot !== undefined &&
    source !== undefined &&
    Object.hasOwn(source.data, snapshot)
    ? { position: source.position, states: source.data[snapshot]! }
    : undefined;
}

function nodeSocket(ws: WebSocket): TextSocket {
  return {
    async send(text) {
      if (ws.readyState !== ws.OPEN) {
        return;
      }
      if (ws.bufferedAmount < HIGH_WATER_BYTES) {
        ws.send(text);
        return;
      }
      await new Promise<void>((resolve) => ws.send(text, () => resolve()));
    },
    close: (code, reason) => ws.close(code, reason),
  };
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
