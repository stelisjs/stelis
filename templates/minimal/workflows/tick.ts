import { cron, defineWorkflow } from "stelisjs";
import { RequestTick } from "../commands/commands.ts";

export const tick = defineWorkflow({
  name: "tick",
  trigger: cron("* * * * *"),
  handler: async (_, { send }) => {
    await send(RequestTick.create({}), { await: true });
  },
});
