import { defineHandler, ExecuteCliCommand, sh } from "stelisjs";
import { Commit } from "../../commands/commands.ts";
import { jobDirectoryOf, readJobAtStage } from "../../utils/jobs.ts";

export default defineHandler({
  trigger: Commit,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const { jobNum } = command.payload;
    const job = await readJobAtStage(ctx, jobNum, command.id);
    const message = `job: ${job.title} at ${job.company}`;
    await ExecuteCliCommand.call({
      cwd: job.worktree,
      command: sh`git add ${jobDirectoryOf(job)} && git commit -m ${message}`,
      tags: { jobNum, stepId: command.id, ...job.thread },
      throws: true,
    });
  },
});
