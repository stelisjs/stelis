import { defineHandler, StopThreadWorkflow } from "stelisjs";
import { StopWorkflow } from "../commands/commands.ts";
import { readJob } from "./utils.ts";

export default defineHandler({
  trigger: StopWorkflow,
  handler: async ({ payload: { jobNum } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    if (job === undefined) {
      throw new Error(`Job #${jobNum} has no thread.`);
    }
    await StopThreadWorkflow.call(job.thread);
  },
});
