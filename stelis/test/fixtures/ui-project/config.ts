import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  type StelisConfig,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";

const ItemAdded = event("ItemAdded", z.object({ name: z.string() }));
const AddItem = command("AddItem", z.object({ name: z.string() }));

const addItem = defineHandler({
  trigger: AddItem,
  handler: async (sent, { emit }) => {
    await emit(ItemAdded.create({ name: sent.payload.name }));
  },
});

export default {
  api: local({
    db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  events: { ItemAdded },
  commands: { AddItem },
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
    addItem,
  ],
  ui: [
    { port: 0, entrypoint: "./ui/items" },
    { port: 0, entrypoint: "demo-ui" },
    { port: 0, entrypoint: "./ui/gone" },
  ],
} satisfies StelisConfig;
