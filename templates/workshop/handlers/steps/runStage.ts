import { defineHandler } from "stelisjs";
import { RunStage } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { commandForStage } from "../../workflows.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: RunStage,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { issueNum, stage, session } = payload;
    const { findIssue } = await getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const command = commandForStage(issue, stage);
    if (!command) {
      throw new Error("There is no such stage.");
    }
    const chosen =
      session !== undefined && command.type === "CommitIssue"
        ? { ...command, payload: { ...command.payload, session } }
        : command;
    const outcome = await sendCommand(chosen);
    if (outcome.status !== "done") {
      throw new Error(outcome.reason ?? `The stage ${stage} did not run.`);
    }
  },
});
