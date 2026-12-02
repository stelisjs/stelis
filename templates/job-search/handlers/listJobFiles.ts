import { defineHandler } from "stelisjs";
import { ListJobFiles } from "../commands/commands.ts";
import { listFiles } from "../utils/files.ts";
import { jobPathOf, readJob } from "../utils/jobs.ts";

export default defineHandler({
  trigger: ListJobFiles,
  handler: async ({ payload: { jobNum } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    return { files: job === undefined ? [] : await listFiles(jobPathOf(job)) };
  },
});
