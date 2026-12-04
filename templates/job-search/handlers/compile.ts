import { defineHandler, ExecuteCliCommand, sh } from "stelisjs";
import { Compile } from "../commands/commands.ts";
import { jobDirectoryOf, readJobAtStage } from "./utils.ts";

export default defineHandler({
  trigger: Compile,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const { jobNum } = command.payload;
    const job = await readJobAtStage(ctx, jobNum);
    const cv = `${jobDirectoryOf(job.workspace)}/cv`;
    await ExecuteCliCommand.call({
      cwd: job.workspace.worktree,
      command: sh`typst compile --root . ${`${cv}/cv.typ`} ${`${cv}/cv.pdf`}`,
      tags: { jobNum, stepId: command.id, ...job.thread },
      throws: true,
    });
  },
});
