import { defineHandler, PostSystemMessage, SetThreadDirectory } from "stelisjs";
import { jobWorkflow } from "../bots/workflows.ts";
import { OpenJobThread } from "../commands/commands.ts";
import { JobThreadOpened } from "../events/events.ts";
import { JOBS_CHANNEL } from "../events/schema.ts";
import { readJob } from "./utils.ts";

export default defineHandler({
  trigger: OpenJobThread,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum, only } }, ctx) => {
    const job = await readJob(ctx, jobNum);
    if (job === undefined) {
      throw new Error(`Job #${jobNum} has no worktree.`);
    }
    if (job.thread !== undefined) {
      return job.thread;
    }
    const { title, company, workspace } = job;
    const { channelId, messageId } = await PostSystemMessage.call({
      channelId: JOBS_CHANNEL,
      content: `Job #${jobNum}: ${title} at ${company}`,
    });
    const thread = { channelId, threadId: messageId };
    await SetThreadDirectory.call({ ...thread, cwd: workspace.worktree });
    await ctx.emit(JobThreadOpened.create({ jobNum, thread }));
    await jobWorkflow.start({
      ...thread,
      input: { jobNum },
      ...(only === undefined ? {} : { only }),
    });
    return thread;
  },
});
