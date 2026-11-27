import { defineHandler, ExecuteCliCommand } from "stelisjs";
import { Lint } from "../../commands/commands.ts";
import { assertIssueIsReady } from "../../utils/assertIssueIsReady.ts";
import { readIssue } from "../../utils/readIssue.ts";

export default defineHandler({
  trigger: Lint,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const issue = await readIssue(ctx, command.payload.issueNum);
    assertIssueIsReady(issue, command.id);
    await ExecuteCliCommand.call({
      cwd: issue.worktree,
      command:
        "pnpm exec vp check --fix --quiet && pnpm exec tsc -p stelis/tsconfig.core.json",
      tags: { issueNum: issue.issueNum, stepId: command.id, ...issue.thread },
      throws: true,
    });
  },
});
