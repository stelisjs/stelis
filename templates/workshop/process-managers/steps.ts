import { defineProcessManager } from "stelisjs";
import {
  ImplementIssue,
  ResumeSession,
  RunProjectCommand,
  StartSession,
} from "../commands/commands.ts";
import {
  IssueFormatted,
  IssueImplemented,
  LintFailed,
  LintSucceeded,
  RebaseFailed,
  WorktreeSetUp,
} from "../events/events.ts";
import { claudeSessionOf, issues } from "../events/projection.ts";

export const startNextStep = defineProcessManager({
  trigger: [
    WorktreeSetUp,
    IssueImplemented,
    IssueFormatted,
    LintSucceeded,
    LintFailed,
    RebaseFailed,
  ],
  handler: async (event, { getState, sendCommand }) => {
    const { issueNum } = event.payload;

    if (WorktreeSetUp.is(event)) {
      await sendCommand(ImplementIssue.create({ issueNum }), { await: false });
    }

    if (IssueImplemented.is(event)) {
      await sendCommand(RunProjectCommand.create({ issueNum, command: "format" }), {
        await: false,
      });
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

    if (LintFailed.is(event)) {
      const { findIssue } = await getState(issues);
      const session = claudeSessionOf(findIssue(issueNum));
      if (!session?.sessionId) return;
      await sendCommand(
        ResumeSession.create({
          issueNum,
          stepId: session.stepId,
          sessionId: session.sessionId,
          claude: session.claude,
          failure: { step: "lint", output: event.payload.output },
        }),
        { await: false },
      );
    }

    if (RebaseFailed.is(event)) {
      await sendCommand(StartSession.create({ issueNum }), { await: false });
    }
  },
});
