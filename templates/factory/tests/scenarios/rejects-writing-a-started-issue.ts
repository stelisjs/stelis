import type { Scenario } from "stelisjs/testing";
import { WriteIssue } from "../../commands/commands.ts";
import { started } from "../given.ts";

const issueNum = 1;

export default {
  description: "keeps the title and the text of an issue once it has started",
  given: started(issueNum),
  when: [WriteIssue.create({ issueNum, title: "Add a login page" })],
  rejected: "Issue #1 has started; it can no longer change.",
} satisfies Scenario;
