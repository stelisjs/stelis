import { STATUS_CODES, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";

export interface SocketRoute {
  matches(path: string): boolean;
  upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>;
  close(): void;
}

export function serveSockets(
  server: Server,
  routes: readonly SocketRoute[],
): { close(): void } {
  server.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const path = (req.url ?? "").split("?", 1)[0]!;
    const route = routes.find((candidate) => candidate.matches(path));
    if (route === undefined) {
      refuseUpgrade(socket, 404);
      return;
    }
    route.upgrade(req, socket, head).catch(() => refuseUpgrade(socket, 500));
  });
  return {
    close() {
      for (const route of routes) {
        route.close();
      }
    },
  };
}

export function refuseUpgrade(socket: Duplex, status: number): void {
  if (socket.destroyed) {
    return;
  }
  socket.write(
    `HTTP/1.1 ${status} ${STATUS_CODES[status]}\r\nconnection: close\r\n\r\n`,
  );
  socket.destroy();
}
