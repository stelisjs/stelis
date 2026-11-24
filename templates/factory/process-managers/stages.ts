import { defineProcessManager } from "stelisjs";
import { CommandHandled } from "stelisjs/events";
import * as commands from "../commands/commands.ts";
import { IssueStarted } from "../events/events.ts";
import { StageName } from "../events/schema.ts";
import { canAutoExecute, issues, nextStage } from "../projections/issues.ts";

export const runFirstStage = defineProcessManager({
  trigger: IssueStarted,
  handler: async ({ payload }, { sendCommand }) => {
    const { issueNum, stages } = payload;
    const [first] = stages;
    if (first !== undefined) {
      await sendCommand(commands[first].create({ issueNum }), {
        await: false,
      });
    }
  },
});

export const runNextStage = defineProcessManager({
  trigger: CommandHandled,
  where: ({ payload }) => StageName.safeParse(payload.command).success,
  handler: async ({ payload }, { getState, sendCommand }) => {
    const { commandId } = payload;
    const state = await getState(issues);
    const issue = Object.values(state.issues).find(({ steps }) =>
      steps.some(({ stepId }) => stepId === commandId),
    );
    const next = issue && nextStage(issue, StageName.parse(payload.command));
    if (
      issue !== undefined &&
      next !== undefined &&
      canAutoExecute(issue, commands[next])
    ) {
      await sendCommand(commands[next].create({ issueNum: issue.issueNum }), {
        await: false,
      });
    }
  },
});
