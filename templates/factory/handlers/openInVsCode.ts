import { existsSync } from "node:fs";
import { defineHandler, ExecuteCliCommand, sh } from "stelisjs";
import { OpenInVsCode } from "../commands/commands.ts";
import { readIssue } from "../utils/readIssue.ts";

export default defineHandler({
  trigger: OpenInVsCode,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, ctx) => {
    const { issueNum, worktree } = await readIssue(ctx, payload.issueNum);
    if (worktree === undefined) {
      throw new Error(`Issue #${issueNum} has not started.`);
    }
    if (!existsSync(worktree)) {
      throw new Error(`The worktree ${worktree} is gone.`);
    }
    await ExecuteCliCommand.call({
      command: sh`code ${worktree}`,
      throws: true,
    });
  },
});
