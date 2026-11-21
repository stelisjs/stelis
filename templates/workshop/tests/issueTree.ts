import { join } from "node:path";
import { IssueCreated, WorktreeCreated } from "../events/events.ts";
import { workshop } from "../project.config.ts";
import { outlineOf } from "../workflows.ts";
import { branchOf } from "../workshop.ts";

export const title = "Add a login page";
export const prompt = "With email.";

const { branch, directory } = branchOf(2, title);

export const issueTree = [
  IssueCreated.create({ issueNum: 1 }),
  IssueCreated.create({ issueNum: 2, dependencyOf: 1 }),
  WorktreeCreated.create({
    issueNum: 2,
    prompt,
    title,
    branch,
    worktree: join(workshop.worktreeRoot, directory),
    base: "0123456789abcdef",
    claude: {},
    workflow: outlineOf(workshop.workflows[0]!),
  }),
  IssueCreated.create({ issueNum: 3, dependencyOf: 2 }),
];
