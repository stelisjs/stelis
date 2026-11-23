import { z } from "zod";
import type { MachinePresence } from "../../../core/runs/ports/machine-link.js";
import type { Signals } from "../../../core/runs/ports/signals.js";
import {
  MACHINE_PING,
  MACHINE_PONG,
  type ApiMessage,
  type MachineHello,
} from "../../../shared/machine-socket.js";
import { reason } from "../../../shared/reason.js";
import type { SocketSession, TextSocket } from "./socket-session.js";

const NORMAL_CLOSURE = 1000;
const POLICY_VIOLATION = 1008;
const REPLACED = 4000;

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

export interface MachineSessionDeps {
  watch(wake: () => void): () => void;
  signals: Signals;
  presence: MachinePresence;
  current: Map<string, TextSocket>;
  warn(message: string): void;
}

export interface MachineState {
  hello?: MachineHello;
  channels: string[];
}

export interface MachineSessionOptions {
  restored?: MachineState;
  save?(state: MachineState): void;
}

export function machineSession(
  socket: TextSocket,
  deps: MachineSessionDeps,
  options: MachineSessionOptions = {},
): SocketSession {
  const { presence, signals, current } = deps;
  let hello: MachineHello | undefined;
  let unwatch = () => {};
  const channels = new Map<string, () => void>();
  const send = (message: ApiMessage) => {
    void socket.send(JSON.stringify(message));
  };
  const save = () => {
    options.save?.({
      ...(hello === undefined ? {} : { hello }),
      channels: [...channels.keys()],
    });
  };
  const subscribe = (channel: string) => {
    if (!channels.has(channel)) {
      channels.set(
        channel,
        signals.subscribe(channel, (signal) =>
          send({ type: "signal", channel, message: signal }),
        ),
      );
    }
  };
  const open = (machine: MachineHello) => {
    hello = machine;
    const before = current.get(machine.machineId);
    current.set(machine.machineId, socket);
    if (before !== undefined && before !== socket) {
      before.close(
        REPLACED,
        "A newer socket of this machine replaced this one.",
      );
    }
    const others = presence.opened(machine);
    unwatch = deps.watch(() => send({ type: "appended" }));
    return others;
  };

  const restored = options.restored;
  if (restored?.hello !== undefined) {
    open(restored.hello);
    for (const channel of restored.channels) {
      subscribe(channel);
    }
  }

  return {
    message(text) {
      if (text === MACHINE_PING) {
        void socket.send(MACHINE_PONG);
        return;
      }
      if (text === MACHINE_PONG) {
        return;
      }
      const message = parseMessage(text);
      if (message === undefined) {
        socket.close(POLICY_VIOLATION, "Not a machine message.");
        return;
      }
      if (hello === undefined) {
        if (message.type !== "hello") {
          socket.close(POLICY_VIOLATION, "A machine says hello first.");
          return;
        }
        const machines = open({
          machineId: message.machineId,
          machine: message.machine,
          groups: message.groups,
        });
        send({ type: "welcome", machines });
        save();
        return;
      }
      switch (message.type) {
        case "subscribe":
          subscribe(message.channel);
          save();
          return;
        case "unsubscribe":
          channels.get(message.channel)?.();
          channels.delete(message.channel);
          save();
          return;
        case "publish":
          signals
            .publish(message.channel, message.message)
            .catch((err: unknown) =>
              deps.warn(
                `Publishing on "${message.channel}" for a machine failed: ${reason(err)}`,
              ),
            );
          return;
        case "hello":
          return;
      }
    },
    closed(code) {
      unwatch();
      for (const unsubscribe of channels.values()) {
        unsubscribe();
      }
      channels.clear();
      if (hello !== undefined && current.get(hello.machineId) === socket) {
        current.delete(hello.machineId);
        presence.closed(hello.machineId, code === NORMAL_CLOSURE);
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
