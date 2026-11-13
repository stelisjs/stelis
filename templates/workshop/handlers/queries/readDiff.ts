import { existsSync } from "node:fs";
import { defineHandler } from "stelisjs";
import { ReadDiff } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { diffStat, mergeBase } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";

export default defineHandler({
  trigger: ReadDiff,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { worktree } = findIssue(payload.issueNum);
    return worktree && existsSync(worktree)
      ? diffStat(worktree, await mergeBase(worktree, workshop.mainBranch))
      : { added: 0, removed: 0 };
  },
});
