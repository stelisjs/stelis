import { cron, defineProcessManager } from "stelisjs";
import { CheckTrunk } from "../commands/commands.ts";

export const watchTrunk = defineProcessManager({
  trigger: cron("* * * * *"),
  concurrency: { onOverlap: "ignore" },
  handler: async (_, { sendCommand }) => {
    await sendCommand(CheckTrunk.create({}), { await: true });
  },
});
