import { WebSocketServer, type WebSocket } from "ws";
import type {
  SessionTerminals,
  TerminalHost,
} from "../../../core/runs/services/terminals.js";
import { LIVE_STREAM_PROTOCOL } from "../../../shared/live-stream.js";
import type { AccessOf } from "../web/access.js";
import { admitSocket } from "../web/live-stream.js";
import { incomingHeaders } from "./incoming.js";
import type { AllowedOrigin } from "../web/origins.js";
import {
  parseTerminalMessage,
  TERMINAL_PATH,
  terminalRunId,
} from "../web/terminal-session.js";
import { refuseUpgrade, type SocketRoute } from "./upgrade.js";

export function terminalSockets(
  sessions: SessionTerminals | undefined,
  accessOf: AccessOf,
  allowedOrigin: AllowedOrigin,
  checksTokens: boolean,
): SocketRoute {
  const terminals = new WebSocketServer({
    noServer: true,
    handleProtocols: (offered) =>
      offered.has(LIVE_STREAM_PROTOCOL) ? LIVE_STREAM_PROTOCOL : false,
  });
  return {
    matches: (path) => TERMINAL_PATH.test(path),
    async upgrade(req, socket, head) {
      if (req.headers.origin === undefined) {
        refuseUpgrade(socket, 403);
        return;
      }
      const admitted = await admitSocket(
        new Request(
          `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`,
          { headers: incomingHeaders(req.headers) },
        ),
        { accessOf, allowedOrigin, checksTokens },
      );
      if (socket.destroyed) {
        return;
      }
      if (admitted instanceof Response) {
        refuseUpgrade(socket, admitted.status);
        return;
      }
      if (admitted.access.role !== undefined) {
        refuseUpgrade(socket, 403);
        return;
      }
      const runId = terminalRunId((req.url ?? "").split("?", 1)[0]!);
      if (
        runId === undefined ||
        sessions === undefined ||
        !sessions.has(runId)
      ) {
        refuseUpgrade(socket, 404);
        return;
      }
      terminals.handleUpgrade(req, socket, head, (ws) =>
        attachTerminal(ws, runId, sessions),
      );
    },
    close() {
      for (const client of terminals.clients) {
        client.terminate();
      }
    },
  };
}

function attachTerminal(ws: WebSocket, name: string, host: TerminalHost): void {
  const unsubscribe = host.attach(name, (chunk) => ws.send(chunk));
  ws.on("close", unsubscribe);
  ws.on("error", () => {});
  ws.on("message", (raw) => {
    const message = parseTerminalMessage(String(raw));
    if (message === undefined) {
      return;
    }
    if (message.type === "input") {
      host.input(name, message.data);
    } else {
      host.resize(name, message.cols, message.rows);
    }
  });
}
