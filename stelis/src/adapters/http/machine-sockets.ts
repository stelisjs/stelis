import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { z } from "zod";
import type { MachinePresence } from "../../core/runs/ports/machine-link.js";
import type { Signals } from "../../core/runs/ports/signals.js";
import {
  MACHINE_PING,
  MACHINE_PING_MS,
  MACHINE_PONG,
  type ApiMessage,
} from "../../shared/machine-socket.js";
import { reason } from "../../shared/reason.js";
import { bearerOf } from "./access.js";
import { refuseUpgrade } from "./upgrade.js";

const NORMAL_CLOSURE = 1000;
const POLICY_VIOLATION = 1008;

const machineMessage = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("hello"),
    machineId: z.string(),
    machine: z.string(),
    groups: z.array(z.string()),
  }),
  z.object({ type: z.literal("subscribe"), channel: z.string() }),
  z.object({ type: z.literal("unsubscribe"), channel: z.string() }),
  z.object({
    type: z.literal("publish"),
    channel: z.string(),
    message: z.unknown(),
  }),
]);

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
  const { presence, signals } = options;
  const warn = options.warn ?? (() => {});
  const idleMs = options.idleMs ?? 3 * MACHINE_PING_MS;
  const server = new WebSocketServer({ noServer: true });
  const current = new Map<string, WebSocket>();

  const serve = (ws: WebSocket) => {
    let machineId: string | undefined;
    let unwatch = () => {};
    const channels = new Map<string, () => void>();
    const idle = setTimeout(() => ws.terminate(), idleMs);
    const send = (message: ApiMessage) => {
      if (ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify(message));
      }
    };

    ws.on("error", () => {});
    ws.on("message", (raw) => {
      idle.refresh();
      const text = String(raw);
      if (text === MACHINE_PING) {
        ws.send(MACHINE_PONG);
        return;
      }
      if (text === MACHINE_PONG) {
        return;
      }
      const message = parseMessage(text);
      if (message === undefined) {
        ws.close(POLICY_VIOLATION, "Not a machine message.");
        return;
      }
      if (machineId === undefined) {
        if (message.type !== "hello") {
          ws.close(POLICY_VIOLATION, "A machine says hello first.");
          return;
        }
        const machine = {
          machineId: message.machineId,
          machine: message.machine,
          groups: message.groups,
        };
        machineId = machine.machineId;
        const before = current.get(machineId);
        current.set(machineId, ws);
        before?.terminate();
        send({ type: "welcome", machines: presence.opened(machine) });
        unwatch = options.watch(() => send({ type: "appended" }));
        return;
      }
      switch (message.type) {
        case "subscribe":
          if (!channels.has(message.channel)) {
            const { channel } = message;
            channels.set(
              channel,
              signals.subscribe(channel, (signal) =>
                send({ type: "signal", channel, message: signal }),
              ),
            );
          }
          return;
        case "unsubscribe":
          channels.get(message.channel)?.();
          channels.delete(message.channel);
          return;
        case "publish":
          signals
            .publish(message.channel, message.message)
            .catch((err: unknown) =>
              warn(
                `Publishing on "${message.channel}" for a machine failed: ${reason(err)}`,
              ),
            );
          return;
        case "hello":
          return;
      }
    });
    ws.on("close", (code) => {
      clearTimeout(idle);
      unwatch();
      for (const unsubscribe of channels.values()) {
        unsubscribe();
      }
      channels.clear();
      if (machineId !== undefined && current.get(machineId) === ws) {
        current.delete(machineId);
        presence.closed(machineId, code === NORMAL_CLOSURE);
      }
    });
  };

  return {
    async upgrade(req, socket, head) {
      const token = bearerOf(req);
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

function parseMessage(
  text: string,
): z.infer<typeof machineMessage> | undefined {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  const parsed = machineMessage.safeParse(body);
  return parsed.success ? parsed.data : undefined;
}
