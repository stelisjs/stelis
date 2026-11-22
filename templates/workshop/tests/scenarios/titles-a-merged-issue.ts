import type { Scenario } from "stelisjs/testing";
import { WriteIssueTitle } from "../../commands/commands.ts";
import {
  IssueCreated,
  IssueMerged,
  IssueWritten,
  MergeStarted,
} from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

const issueNum = 1;

export default {
  description: "titles a merged issue",
  given: [
    IssueCreated.create({ issueNum }),
    IssueWritten.create({ issueNum, title: "Add a log" }),
    MergeStarted.create({ issueNum, into: "main" }),
    IssueMerged.create({ issueNum, head: "main", sha: "0123456789abcdef" }),
  ],
  when: [WriteIssueTitle.create({ issueNum, title: "Add a login page" })],
  expectProjection: [
    issueList,
    { issues: { [issueNum]: { status: "merged", title: "Add a login page" } } },
  ],
} satisfies Scenario;
