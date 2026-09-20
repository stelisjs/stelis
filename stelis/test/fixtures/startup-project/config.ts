import { setTimeout as delay } from "node:timers/promises";
import { defineWorkflow, event, Started, type StelisConfig } from "stelisjs";
import { z } from "zod";

const ListenerReady = event("ListenerReady", z.object({}));
const ListenerClosed = event("ListenerClosed", z.object({}));

export default {
  db: process.env.DATABASE_URL!,
  port: Number(process.env.STELIS_PORT ?? 0),
  events: { ListenerReady, ListenerClosed },
  workflows: [
    defineWorkflow({
      name: "listener",
      trigger: Started,
      async handler(_, { signal, emit }) {
        const aborted = new Promise<void>((resolve) => {
          if (signal.aborted) resolve();
          else signal.addEventListener("abort", () => resolve(), { once: true });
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
} satisfies StelisConfig;
