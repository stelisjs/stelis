import type { Scenario } from "stelisjs/testing";
import { ad, researching, startApplication, worktreeAdded } from "../given.ts";

export default {
  description: "refuses the application of a job while it runs",
  given: [ad(1), worktreeAdded(1), ...researching(1)],
  when: [startApplication(1, ["tailor-cv"])],
  failed: '"Job #1: Senior engineer at Acme" is still running.',
} satisfies Scenario;
