import { join } from "node:path";
import { defineHandler, PostSystemMessage, SetThreadDirectory } from "stelisjs";
import { OpenJobThread } from "../commands/commands.ts";
import { JobThreadOpened } from "../events/events.ts";
import { JOBS_CHANNEL } from "../events/schema.ts";
import { addWorktree } from "../git/git.ts";
import { jobSearch } from "../job-search.config.ts";
import { directoryOf, readAd, readJob } from "../utils/jobs.ts";

export default defineHandler({
  trigger: OpenJobThread,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum } }, ctx) => {
    const ad = await readAd(ctx, jobNum);
    const job = await readJob(ctx, jobNum);
    if (job !== undefined) {
      return job.thread;
    }
    const { title, company } = ad;
    const directory = directoryOf(jobNum, ad);
    const branch = `${jobSearch.jobDirectory}/${directory}`;
    const worktree = join(jobSearch.worktreeRoot, directory);
    await addWorktree(jobSearch.target, worktree, branch, jobSearch.mainBranch);
    const { channelId, messageId } = await PostSystemMessage.call({
      channelId: JOBS_CHANNEL,
      content: `Job #${jobNum}: ${title} at ${company}`,
    });
    const thread = { channelId, threadId: messageId };
    await SetThreadDirectory.call({ ...thread, cwd: worktree });
    await ctx.emit(
      JobThreadOpened.create({
        jobNum,
        thread,
        title,
        company,
        directory,
        branch,
        worktree,
      }),
    );
    return thread;
  },
});
