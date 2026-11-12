import { defineProcessManager } from "stelisjs";
import { ImplementIssue, RunProjectCommand } from "../commands/commands.ts";
import { IssueFormatted, LintSucceeded, WorktreeSetUp } from "../events/events.ts";

export const startNextStep = defineProcessManager({
  trigger: [WorktreeSetUp, IssueFormatted, LintSucceeded],
  handler: async (event, { sendCommand }) => {
    const { issueNum } = event.payload;

    if (WorktreeSetUp.is(event)) {
      await sendCommand(ImplementIssue.create({ issueNum }), { await: false });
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
