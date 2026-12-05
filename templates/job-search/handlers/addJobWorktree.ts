import { defineHandler } from "stelisjs";
import { AddJobWorktree } from "../commands/commands.ts";
import { JobWorktreeAdded } from "../events/events.ts";
import { addWorktree } from "../git/git.ts";
import { jobSearch } from "../job-search.config.ts";
import { readAd, readJob, workspaceOf } from "./utils.ts";

export default defineHandler({
  trigger: AddJobWorktree,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum } }, ctx) => {
    const ad = await readAd(ctx, jobNum);
    if ((await readJob(ctx, jobNum)) !== undefined) {
      return;
    }
    const workspace = workspaceOf(jobNum, ad);
    await addWorktree(
      jobSearch.target,
      workspace.worktree,
      workspace.branch,
      jobSearch.mainBranch,
    );
    await ctx.emit(
      JobWorktreeAdded.create({
        jobNum,
        title: ad.title,
        company: ad.company,
        workspace,
      }),
    );
  },
});
