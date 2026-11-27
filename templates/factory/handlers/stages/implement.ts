import { defineHandler, RunAgentSession } from "stelisjs";
import { GetIssue, Implement } from "../../commands/commands.ts";
import { promptOf } from "../../utils/promptOf.ts";
import { assertIssueIsReady } from "../../utils/assertIssueIsReady.ts";
import { readIssue } from "../../utils/readIssue.ts";
import { modelFlags } from "../../utils/modelFlags.ts";

export default defineHandler({
  trigger: Implement,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const issue = await readIssue(ctx, command.payload.issueNum);
    assertIssueIsReady(issue, command.id);
    const end = await RunAgentSession.call({
      prompt: command.payload.prompt ?? promptOf("implement", issue),
      resume: command.payload.session,
      tools: [GetIssue.name],
      permissionMode: "auto",
      flags: modelFlags(issue, "Implement"),
      cwd: issue.worktree,
      tags: { issueNum: issue.issueNum, stepId: command.id, ...issue.thread },
    });
    if (end.outcome !== "done") {
      throw new Error(`The session ${end.outcome}.`);
    }
    return { message: end.message };
  },
});
