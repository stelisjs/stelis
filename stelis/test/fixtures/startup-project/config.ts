import { setTimeout as delay } from "node:timers/promises";
import {
  local,
  command,
  defineHandler,
  defineProcessManager,
  event,
  Started,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";
import { z } from "zod";

const Listen = command("Listen", z.object({}));
const ListenerReady = event("ListenerReady", z.object({}));
const ListenerClosed = event("ListenerClosed", z.object({}));

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { ListenerReady, ListenerClosed },
  commands: { Listen },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    defineHandler({
      trigger: Listen,
      async handler(_, { signal, emit }) {
        const aborted = new Promise<void>((resolve) => {
          if (signal.aborted) {
            resolve();
          } else {
            signal.addEventListener("abort", () => resolve(), { once: true });
          }
        });
        try {
          await emit(ListenerReady.create({}));
          console.log("listener ready");
          await aborted;
        } finally {
          await delay(50);
          await emit(ListenerClosed.create({}));
        }
      },
    }),
  ],
  processManagers: {
    listener: defineProcessManager({
      trigger: Started,
      async handler(_, { sendCommand }) {
        await sendCommand(Listen.create({}));
      },
    }),
  },
} satisfies StelisConfig;
