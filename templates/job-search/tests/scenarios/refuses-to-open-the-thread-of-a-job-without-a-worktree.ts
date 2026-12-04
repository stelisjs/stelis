import type { Scenario } from "stelisjs/testing";
import { OpenJobThread } from "../../commands/commands.ts";
import { ad } from "../given.ts";

export default {
  description: "refuses to open the thread of a job that has no worktree yet",
  given: [ad(1)],
  when: [OpenJobThread.create({ jobNum: 1 })],
  rejected: "Job #1 has no worktree.",
} satisfies Scenario;
