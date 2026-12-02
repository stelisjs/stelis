import { defineHandler } from "stelisjs";
import { OpenJobThread, StartScenario } from "../commands/commands.ts";
import { ScenarioStarted } from "../events/events.ts";
import { scenarioOf, stageName } from "../job-search.config.ts";
import { refuseRunning } from "../utils/jobs.ts";

export default defineHandler({
  trigger: StartScenario,
  concurrency: { limit: 1, key: (command) => command.payload.jobNum },
  handler: async ({ payload }, ctx) => {
    const { jobNum } = payload;
    const scenario = scenarioOf(payload.scenario);
    await refuseRunning(ctx, jobNum);
    await OpenJobThread.call({ jobNum });
    await ctx.emit(
      ScenarioStarted.create({
        jobNum,
        scenario: scenario.id,
        stages: scenario.stages.map(stageName),
      }),
    );
  },
});
