import { join } from "node:path";
import { defineHandler, ExecuteCliCommand, sh } from "stelisjs";
import { Merge } from "../../commands/commands.ts";
import { IssueMerged } from "../../events/events.ts";
import { factory } from "../../factory.config.ts";
import { checkedOutBranch, revParse } from "../../git/git.ts";
import { assertIssueIsReady } from "../../utils/assertIssueIsReady.ts";
import { readIssue } from "../../utils/readIssue.ts";

const MERGE = join(import.meta.dirname, "../../scripts/merge.ts");

export default defineHandler({
  trigger: Merge,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const { target, mainBranch } = factory;
    const issue = await readIssue(ctx, command.payload.issueNum);
    assertIssueIsReady(issue, command.id);
    const { issueNum, worktree, branch = "" } = issue;
    const current = await checkedOutBranch(target);
    if (current !== mainBranch) {
      throw new Error(
        `${target} has ${current} checked out, so ${branch} cannot merge into ${mainBranch}.`,
      );
    }
    const base = await revParse(target, mainBranch);
    await ExecuteCliCommand.call({
      cwd: target,
      command: sh`node ${MERGE} ${branch} ${worktree}`,
      tags: { issueNum, stepId: command.id, ...issue.thread },
      throws: true,
    });
    const sha = await revParse(target, mainBranch);
    await ctx.emit(IssueMerged.create({ issueNum, base, sha }));
    return { sha };
  },
});
