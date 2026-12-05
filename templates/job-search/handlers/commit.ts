import { defineHandler, ExecuteCliCommand, sh } from "stelisjs";
import { Commit } from "../commands/commands.ts";
import { APPLICATION_DIRECTORY } from "../events/schema.ts";
import { jobDirectoryOf, readJobAtStage } from "./utils.ts";

export default defineHandler({
  trigger: Commit,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const { jobNum } = command.payload;
    const job = await readJobAtStage(ctx, jobNum);
    const message = `job: ${job.title} at ${job.company}`;
    const directory = jobDirectoryOf(job.workspace);
    const answersBeingWritten = `:(exclude)${directory}/${APPLICATION_DIRECTORY}`;
    await ExecuteCliCommand.call({
      cwd: job.workspace.worktree,
      command: sh`git add ${directory} ${answersBeingWritten} && git commit -m ${message}`,
      tags: { jobNum, stepId: command.id },
      throws: true,
    });
  },
});
