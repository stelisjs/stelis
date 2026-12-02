import { defineHandler } from "stelisjs";
import { OpenJobThread, StartWorkflow } from "../commands/commands.ts";
import { jobWorkflow } from "../bots/workflows.ts";

export default defineHandler({
  trigger: StartWorkflow,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum, scenarios } }) => {
    const thread = await OpenJobThread.call({ jobNum });
    await jobWorkflow.start({ ...thread, input: { jobNum }, only: scenarios });
  },
});
