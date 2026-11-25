import type { Scenario } from "stelisjs/testing";
import { OpenInVsCode } from "../../commands/commands.ts";
import { written } from "../given.ts";

const issueNum = 1;

export default {
  description: "rejects opening an issue that has no worktree in VS Code",
  given: written(issueNum),
  when: [OpenInVsCode.create({ issueNum })],
  rejected: "Issue #1 has not started.",
} satisfies Scenario;
