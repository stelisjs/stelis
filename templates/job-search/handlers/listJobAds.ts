import { defineHandler } from "stelisjs";
import { ListJobAds } from "../commands/commands.ts";
import { jobs, listJobAds } from "../read-models/jobs.ts";

export default defineHandler({
  trigger: ListJobAds,
  handler: async ({ payload }, { readModel }) =>
    listJobAds(await readModel(jobs), payload),
});
