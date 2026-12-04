import { defineChannel } from "stelisjs";
import { bots } from "../job-search.config.ts";
import { JOBS_CHANNEL, SEARCHES_CHANNEL } from "../events/schema.ts";
import { jobWorkflow, openJobWorkflow, searchWorkflow } from "./workflows.ts";

export const searchesChannel = defineChannel({
  id: SEARCHES_CHANNEL,
  name: "Searches",
  bots: [
    { bot: bots.researcher, notify: "all" },
    { bot: bots.deduplicator, notify: "mentions" },
  ],
  workflows: [searchWorkflow],
});

export const jobsChannel = defineChannel({
  id: JOBS_CHANNEL,
  name: "Jobs",
  bots: [
    { bot: bots.jobResearcher, notify: "mentions" },
    { bot: bots.cvTailor, notify: "mentions" },
    { bot: bots.applicationWriter, notify: "mentions" },
  ],
  workflows: [openJobWorkflow, jobWorkflow],
});
