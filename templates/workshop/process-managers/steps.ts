import { defineProcessManager } from "stelisjs";
import { RunProjectCommand, RunStage } from "../commands/commands.ts";
import { IssueFormatted, LintSucceeded, StageFinished, WorktreeSetUp } from "../events/events.ts";
import { issues, stagesOf } from "../events/projection.ts";

export const startNextStep = defineProcessManager({
  trigger: [WorktreeSetUp, StageFinished, IssueFormatted, LintSucceeded],
  handler: async (event, { getState, sendCommand }) => {
    const { issueNum } = event.payload;

    if (WorktreeSetUp.is(event)) {
      await sendCommand(RunStage.create({ issueNum, stage: 0 }), { await: false });
    }

    if (StageFinished.is(event)) {
      const stage = event.payload.stage + 1;
      const { findIssue } = await getState(issues);
      const next = stagesOf(findIssue(issueNum))[stage];
      if (next && next.kind !== "approval")
        await sendCommand(RunStage.create({ issueNum, stage }), { await: false });
    }

    if (IssueFormatted.is(event)) {
      await sendCommand(RunProjectCommand.create({ issueNum, command: "lint" }), {
        await: false,
      });
    }

    if (LintSucceeded.is(event)) {
      await sendCommand(RunProjectCommand.create({ issueNum, command: "test" }), {
        await: false,
      });
    }
  },
});
