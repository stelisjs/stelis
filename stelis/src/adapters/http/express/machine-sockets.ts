import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import type { MachinePresence } from "../../../core/runs/ports/machine-link.js";
import type { Signals } from "../../../core/runs/ports/signals.js";
import { MACHINE_PING_MS } from "../../../shared/machine-socket.js";
import { bearerOf } from "../web/access.js";
import { machineSession } from "../web/machine-session.js";
import type { TextSocket } from "../web/socket-session.js";
import { refuseUpgrade } from "./upgrade.js";

export interface MachineSocketsOptions {
  watch(wake: () => void): () => void;
  signals: Signals;
  presence: MachinePresence;
  checkToken(token: string): boolean | Promise<boolean>;
  idleMs?: number;
  warn?: (message: string) => void;
}

export interface MachineSockets {
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
  close(): void;
}

export function machineSockets(options: MachineSocketsOptions): MachineSockets {
  const idleMs = options.idleMs ?? 3 * MACHINE_PING_MS;
  const server = new WebSocketServer({ noServer: true });
  const deps = {
    watch: options.watch,
    signals: options.signals,
    presence: options.presence,
    current: new Map<string, TextSocket>(),
    warn: options.warn ?? (() => {}),
  };

  const serve = (ws: WebSocket) => {
    const idle = setTimeout(() => ws.terminate(), idleMs);
    const session = machineSession(
      {
        send(text) {
          if (ws.readyState === ws.OPEN) {
            ws.send(text);
          }
        },
        close: (code, reason) => ws.close(code, reason),
      },
      deps,
    );
    ws.on("error", () => {});
    ws.on("message", (raw) => {
      idle.refresh();
      session.message(String(raw));
    });
    ws.on("close", (code) => {
      clearTimeout(idle);
      session.closed(code);
    });
  };

  return {
    async upgrade(req, socket, head) {
      const token = bearerOf(req.headers.authorization);
      const allowed =
        token !== undefined &&
        (await Promise.resolve(options.checkToken(token)).catch(() => false));
      if (socket.destroyed) {
        return;
      }
      if (!allowed) {
        refuseUpgrade(socket, 401);
        return;
      }
      server.handleUpgrade(req, socket, head, serve);
    },
    close() {
      for (const client of server.clients) {
        client.terminate();
      }
    },
  };
}
