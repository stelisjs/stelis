import { defineHandler, RunAgentSession } from "stelisjs";
import { GetIssue, Plan, UpsertPlan } from "../../commands/commands.ts";
import { promptOf } from "../../utils/promptOf.ts";
import { assertIssueIsReady } from "../../utils/assertIssueIsReady.ts";
import { readIssue } from "../../utils/readIssue.ts";
import { modelFlags } from "../../utils/modelFlags.ts";

export default defineHandler({
  trigger: Plan,
  concurrency: { limit: Infinity },
  handler: async (command, ctx) => {
    const issue = await readIssue(ctx, command.payload.issueNum);
    assertIssueIsReady(issue, command.id);
    const end = await RunAgentSession.call({
      prompt: command.payload.prompt ?? promptOf("plan", issue),
      resume: command.payload.session,
      tools: [GetIssue.name, UpsertPlan.name],
      permissionMode: "auto",
      flags: modelFlags(issue, "Plan"),
      endOn: UpsertPlan.name,
      cwd: issue.worktree,
      tags: { issueNum: issue.issueNum, stepId: command.id, ...issue.thread },
    });
    if (end.outcome !== "done") {
      throw new Error(`The session ${end.outcome}.`);
    }
    if (end.entry === undefined || !UpsertPlan.is(end.entry)) {
      throw new Error("Claude ended without saving a plan.");
    }
    return { message: end.entry.payload.plan };
  },
});
