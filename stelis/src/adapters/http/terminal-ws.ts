import type { Server } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { SessionTerminals, TerminalHost } from "../../core/runs/services/terminals.js";
import type { AccessOf } from "./access.js";
import { isLoopbackOrigin } from "./loopback.js";

const TERMINAL_PATH = /^\/api\/runs\/([^/?#]+)\/terminal$/;

const terminalMessage = z.union([
  z.object({ type: z.literal("input"), data: z.string() }),
  z.object({ type: z.literal("resize"), cols: z.number(), rows: z.number() }),
]);

export function serveTerminals(
  server: Server,
  sessions: SessionTerminals | undefined,
  accessOf: AccessOf,
): { close(): void } {
  const terminals = new WebSocketServer({ noServer: true });
  server.on("upgrade", async (req, socket, head) => {
    const origin = req.headers.origin;
    if (origin === undefined || !isLoopbackOrigin(origin)) {
      refuseUpgrade(socket, "403 Forbidden");
      return;
    }
    const access = await accessOf(req).catch(() => undefined);
    if (socket.destroyed) {
      return;
    }
    if (access === undefined) {
      refuseUpgrade(socket, "401 Unauthorized");
      return;
    }
    if (access.role !== undefined) {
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
  return {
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

function refuseUpgrade(socket: Duplex, statusLine: string): void {
  socket.write(`HTTP/1.1 ${statusLine}\r\nconnection: close\r\n\r\n`);
  socket.destroy();
}

function terminalRunId(url: string): string | undefined {
  const match = TERMINAL_PATH.exec(url);
  if (match === null) {
    return undefined;
  }
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return undefined;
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
