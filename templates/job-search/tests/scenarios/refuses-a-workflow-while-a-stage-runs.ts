import type { Scenario } from "stelisjs/testing";
import { StartWorkflow } from "../../commands/commands.ts";
import { ad, opened, researching } from "../given.ts";

export default {
  description: "refuses to start a workflow while a stage of the job runs",
  given: [ad(1), ...opened(1), ...researching(1)],
  when: [StartWorkflow.create({ jobNum: 1, scenarios: ["tailor-cv"] })],
  rejected: "Job #1 is still at Research.",
} satisfies Scenario;
