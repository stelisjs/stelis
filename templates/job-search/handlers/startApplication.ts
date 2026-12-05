import { defineHandler } from "stelisjs";
import { jobWorkflow } from "../bots/workflows.ts";
import { StartApplication } from "../commands/commands.ts";
import { readAd, workspaceOf } from "./utils.ts";

export default defineHandler({
  trigger: StartApplication,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum, only } }, ctx) => {
    const ad = await readAd(ctx, jobNum);
    await jobWorkflow.start({
      key: String(jobNum),
      title: `Job #${jobNum}: ${ad.title} at ${ad.company}`,
      cwd: workspaceOf(jobNum, ad).worktree,
      input: { jobNum },
      ...(only === undefined ? {} : { only }),
    });
  },
});
