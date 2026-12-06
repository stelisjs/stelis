import { defineHandler } from "stelisjs";
import { cvWorkflow } from "../bots/workflows.ts";
import { ReadCv } from "../commands/commands.ts";
import { cvRunOf, jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: ReadCv,
  concurrency: { limit: 1 },
  handler: async (_, { getState }) => {
    const state = await getState(jobSearchProjection);
    if (state.cv === undefined) {
      throw new Error("Upload a CV first.");
    }
    if (cvRunOf(state)?.status === "running") {
      throw new Error("The CV is being read.");
    }
    await cvWorkflow.start({ input: {} });
  },
});
