import { IssueCreated, IssueStarted, IssueWritten } from "../events/events.ts";
import { factory } from "../factory.config.ts";
import { stagesOf } from "../handlers/startIssue.ts";

export const written = (issueNum: number) => [
  IssueCreated.create({ issueNum }),
  IssueWritten.create({ issueNum, title: "Add a log", prompt: "Log it." }),
];

export function started(
  issueNum: number,
  id = "implement-simplify",
  worktree = factory.target,
) {
  const scenario = factory.scenarios.find((each) => each.id === id)!;
  return [
    ...written(issueNum),
    IssueStarted.create({
      issueNum,
      stages: stagesOf(scenario),
      branch: `factory/${issueNum}-add-a-log`,
      worktree,
    }),
  ];
}
