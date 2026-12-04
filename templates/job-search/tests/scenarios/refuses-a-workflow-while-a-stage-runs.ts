import { StartWorkflow } from "stelisjs/events";
import type { Scenario } from "stelisjs/testing";
import { ad, jobThread, opened, researching } from "../given.ts";

export default {
  description: "refuses to start a workflow while a stage of the job runs",
  given: [ad(1), ...opened(1), ...researching(1)],
  when: [
    StartWorkflow.create({
      ...jobThread(1),
      workflow: "job",
      input: { jobNum: 1 },
      only: ["tailor-cv"],
    }),
  ],
  rejected: 'Thread job-1 is still running "job".',
} satisfies Scenario;
