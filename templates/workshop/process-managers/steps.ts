import { defineProcessManager } from "stelisjs";
import { IssueStarted, StageEnded, WorktreeCreated } from "../events/events.ts";
import { issueList } from "../projections/issueListProjection.ts";
import { stageNamed } from "../projections/issuesSelectors.ts";
import { commandAfterFailure, commandForStage } from "../workflows.ts";

export const startFirstStage = defineProcessManager({
  trigger: [WorktreeCreated, IssueStarted],
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { findIssue } = await getState(issueList);
    const issue = findIssue(payload.issueNum);

    const command = commandForStage(issue, payload.workflow.stages[0]?.name);
    if (command) {
      await sendCommand(command, { await: false });
    }
  },
});

export const startNextStage = defineProcessManager({
  trigger: [StageEnded],
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { issueNum, stage, outcome, output = "" } = payload;
    const { findIssue } = await getState(issueList);
    const issue = findIssue(issueNum);
    if (issue.interacted) {
      return;
    }

    const command =
      outcome === "failed"
        ? commandAfterFailure(issue, { stage, output })
        : commandForStage(issue, stageNamed(issue, stage)?.onSuccess);
    if (command) {
      await sendCommand(command, { await: false });
    }
  },
});
