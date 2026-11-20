import { defineHandler } from "stelisjs";
import { RunStage } from "../../commands/commands.ts";
import { isRetryable } from "../../events/schema.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { stageNamed, stepOf } from "../../projections/issuesSelectors.ts";
import { commandForStage } from "../../workflows.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

export default defineHandler({
  trigger: RunStage,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { issueNum, stage, session } = payload;
    const { findIssue } = await getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const found = stageNamed(issue, stage);
    const command = commandForStage(issue, stage);
    if (!found || !command) {
      throw new Error("There is no such stage.");
    }
    if (!isRetryable(found) && stepOf(issue, stage)) {
      throw new Error(`The ${stage} stage cannot run again.`);
    }
    const chosen =
      session !== undefined &&
      (command.type === "CommitIssue" ||
        command.type === "RecordScreenshots" ||
        command.type === "RunIssueSession")
        ? { ...command, payload: { ...command.payload, session } }
        : command;
    const outcome = await sendCommand(chosen);
    if (outcome.status !== "done") {
      throw new Error(outcome.reason ?? `The stage ${stage} did not run.`);
    }
  },
});
