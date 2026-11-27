import { defineHandler } from "stelisjs";
import { ReadDiff } from "../commands/commands.ts";
import { readIssue } from "../utils/readIssue.ts";
import { factory } from "../factory.config.ts";
import { changedFiles, filesBetween } from "../git/git.ts";

export default defineHandler({
  trigger: ReadDiff,
  handler: async ({ payload }, ctx) => {
    const { issueNum, worktree, merged } = await readIssue(
      ctx,
      payload.issueNum,
    );
    if (worktree === undefined) {
      throw new Error(`Issue #${issueNum} has not started.`);
    }
    return {
      files:
        merged === undefined
          ? await changedFiles(worktree, factory.mainBranch)
          : await filesBetween(factory.target, merged.base, merged.sha),
    };
  },
});
