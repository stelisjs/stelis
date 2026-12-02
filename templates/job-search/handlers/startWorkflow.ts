import { defineHandler } from "stelisjs";
import { OpenJobThread, StartWorkflow } from "../commands/commands.ts";
import { WorkflowStarted } from "../events/events.ts";
import { jobSearch, scenarioOf } from "../job-search.config.ts";
import { refuseRunning } from "../utils/jobs.ts";

export default defineHandler({
  trigger: StartWorkflow,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload: { jobNum, scenarios } }, ctx) => {
    scenarios.forEach(scenarioOf);
    await refuseRunning(ctx, jobNum);
    await OpenJobThread.call({ jobNum });
    await ctx.emit(
      WorkflowStarted.create({
        jobNum,
        scenarios: jobSearch.scenarios
          .map(({ id }) => id)
          .filter((id) => scenarios.includes(id)),
      }),
    );
  },
});
