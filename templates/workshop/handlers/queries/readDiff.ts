import { existsSync } from "node:fs";
import { defineHandler } from "stelisjs";
import { ReadDiff } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import { diffStat } from "../../git/git.ts";

export default defineHandler({
  trigger: ReadDiff,
  handler: async ({ payload }, { getState }) => {
    const { findIssue } = await getState(issues);
    const { worktree, base } = findIssue(payload.issueNum);
    return worktree && base && existsSync(worktree)
      ? diffStat(worktree, base)
      : { added: 0, removed: 0 };
  },
});
