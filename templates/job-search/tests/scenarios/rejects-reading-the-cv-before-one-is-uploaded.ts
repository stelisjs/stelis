import type { Scenario } from "stelisjs/testing";
import { ReadCv } from "../../commands/commands.ts";

export default {
  description: "rejects reading the CV before one is uploaded",
  when: [ReadCv.create({})],
  rejected: "Upload a CV first.",
} satisfies Scenario;
