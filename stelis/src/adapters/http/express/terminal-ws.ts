import type { IncomingMessage } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type {
  SessionTerminals,
  TerminalHost,
} from "../../../core/runs/services/terminals.js";
import type { AccessOf } from "../web/access.js";
import { incomingRequest } from "./incoming.js";
import type { AllowedOrigin } from "../web/origins.js";
import { refuseUpgrade, type SocketRoute } from "./upgrade.js";

const TERMINAL_PATH = /^\/api\/runs\/([^/?#]+)\/terminal$/;

const terminalMessage = z.union([
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({ type: z.literal("resize"), cols: z.number(), rows: z.number() }),
]);

export function terminalSockets(
  sessions: SessionTerminals | undefined,
  accessOf: AccessOf,
  allowedOrigin: AllowedOrigin,
): SocketRoute {
  const terminals = new WebSocketServer({ noServer: true });
  return {
    matches: (path) => TERMINAL_PATH.test(path),
    async upgrade(req, socket, head) {
      const origin = req.headers.origin;
      if (origin === undefined || !allowedOrigin(origin, req.headers.host)) {
        refuseUpgrade(socket, 403);
        return;
      }
      const access = await accessOf(incomingRequest(req)).catch(
        () => undefined,
      );
      if (socket.destroyed) {
        return;
      }
      if (access === undefined) {
        refuseUpgrade(socket, 401);
        return;
      }
      if (access.role !== undefined) {
        refuseUpgrade(socket, 403);
        return;
      }
      const runId = terminalRunId(req);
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
    const message = parseTerminalMessage(raw);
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

function terminalRunId(req: IncomingMessage): string | undefined {
  const match = TERMINAL_PATH.exec((req.url ?? "").split("?", 1)[0]!);
  if (match === null) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
}

function parseTerminalMessage(
  raw: unknown,
): z.infer<typeof terminalMessage> | undefined {
  let body: unknown;
  try {
    body = JSON.parse(String(raw));
  } catch {
    return undefined;
  }
  const parsed = terminalMessage.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}
