import { defineHandler, RunAgentSession } from "stelisjs";
import { Commit, GetIssue } from "../../commands/commands.ts";
import { factory } from "../../factory.config.ts";
import {
  git,
  isAncestor,
  isClean,
  rebaseInProgress,
  revParse,
} from "../../git/git.ts";
import { promptOf } from "../../utils/promptOf.ts";
import { assertIssueIsReady } from "../../utils/assertIssueIsReady.ts";
import { readIssue } from "../../utils/readIssue.ts";
import { modelFlags } from "../../utils/modelFlags.ts";

export default defineHandler({
  trigger: Commit,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const issue = await readIssue(ctx, command.payload.issueNum);
    assertIssueIsReady(issue, command.id);
    const { worktree } = issue;
    const { mainBranch } = factory;
    if (await isClean(worktree)) {
      if (await isAncestor(worktree, mainBranch, "HEAD")) {
        return { sha: await revParse(worktree, "HEAD") };
      }
    } else {
      await git(worktree, ["add", "-A"]);
    }
    const end = await RunAgentSession.call({
      prompt: promptOf("commit", issue),
      tools: [GetIssue.name],
      permissionMode: "auto",
      flags: modelFlags(issue, "Commit"),
      cwd: worktree,
      tags: { issueNum: issue.issueNum, stepId: command.id, ...issue.thread },
    });
    if (end.outcome !== "done") {
      throw new Error(`The session ${end.outcome}.`);
    }
    if (await rebaseInProgress(worktree)) {
      throw new Error("Claude ended its turn in the middle of a rebase.");
    }
    if (!(await isClean(worktree))) {
      throw new Error(
        "Claude ended its turn with uncommitted changes in the worktree.",
      );
    }
    if (!(await isAncestor(worktree, mainBranch, "HEAD"))) {
      throw new Error(
        `Claude ended its turn without rebasing the branch onto ${mainBranch}.`,
      );
    }
    return { message: end.message, sha: await revParse(worktree, "HEAD") };
  },
});
