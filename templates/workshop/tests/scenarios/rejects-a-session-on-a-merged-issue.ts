import type { Scenario } from "stelisjs/testing";
import { RunIssueSession } from "../../commands/commands.ts";
import {
  IssueCreated,
  IssueMerged,
  MergeStarted,
} from "../../events/events.ts";

const issueNum = 1;

export default {
  description: "starts no session on a merged issue",
  given: [
    IssueCreated.create({ issueNum }),
    MergeStarted.create({ issueNum, into: "main" }),
    IssueMerged.create({ issueNum, head: "main", sha: "0123456789abcdef" }),
  ],
  when: [RunIssueSession.create({ issueNum })],
  rejected: "The issue is merged.",
} satisfies Scenario;
