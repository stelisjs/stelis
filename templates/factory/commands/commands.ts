import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  Diff,
  IssueBrief,
  IssueNum,
  IssueRef,
  ScenarioInfo,
  StepId,
} from "../events/schema.ts";

export const CreateIssue = command("CreateIssue", z.object({}), {
  result: IssueRef,
});

export const WriteIssue = command(
  "WriteIssue",
  z.object({
    issueNum: IssueNum,
    title: z.string().optional(),
    prompt: z.string().optional(),
  }),
);

export const StartIssue = command(
  "StartIssue",
  z.object({ issueNum: IssueNum, scenario: z.string().min(1) }),
);

export const Setup = command("Setup", z.object({ issueNum: IssueNum }));

export const Plan = command(
  "Plan",
  z.object({
    issueNum: IssueNum,
    prompt: z.string().trim().min(1).optional(),
    session: z.string().min(1).optional(),
  }),
  { result: z.object({ message: z.string().optional() }) },
);

export const Implement = command(
  "Implement",
  z.object({
    issueNum: IssueNum,
    prompt: z.string().trim().min(1).optional(),
    session: z.string().min(1).optional(),
  }),
  { result: z.object({ message: z.string().optional() }) },
);

export const Simplify = command(
  "Simplify",
  z.object({
    issueNum: IssueNum,
    prompt: z.string().trim().min(1).optional(),
    session: z.string().min(1).optional(),
  }),
  { result: z.object({ message: z.string().optional() }) },
);

export const Review = command(
  "Review",
  z.object({
    issueNum: IssueNum,
    prompt: z.string().trim().min(1).optional(),
    session: z.string().min(1).optional(),
  }),
  { result: z.object({ message: z.string().optional() }) },
);

export const Format = command("Format", z.object({ issueNum: IssueNum }));

export const Lint = command("Lint", z.object({ issueNum: IssueNum }));

export const Test = command("Test", z.object({ issueNum: IssueNum }));

export const Commit = command("Commit", z.object({ issueNum: IssueNum }), {
  result: z.object({ message: z.string().optional(), sha: z.string() }),
});

export const Merge = command("Merge", z.object({ issueNum: IssueNum }), {
  result: z.object({ sha: z.string() }),
});

export const DeleteIssue = command(
  "DeleteIssue",
  z.object({ issueNum: IssueNum }),
);

export const UpsertPlan = command(
  "UpsertPlan",
  z
    .object({
      issueNum: IssueNum,
      plan: z.string().trim().min(1).describe("The whole plan in markdown."),
    })
    .describe(
      "Save the whole implementation plan for the issue this session works on, replacing any earlier one. Saving it ends the planning session.",
    ),
);

export const GetIssue = query(
  "GetIssue",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Read an issue: its title, its text, the plan saved for it when there is one, and the steps it has been through so far, oldest first.",
    ),
  { result: IssueBrief },
);

export const ReadDiff = query("ReadDiff", z.object({ issueNum: IssueNum }), {
  result: Diff,
});

export const ListScenarios = query("ListScenarios", z.object({}), {
  result: z.object({ scenarios: z.array(ScenarioInfo) }),
});

export const NewIssue = uiCommand("NewIssue", z.object({}));

export const OpenIssue = uiCommand(
  "OpenIssue",
  z.object({
    issueNum: IssueNum,
    text: z.boolean().optional(),
    stepId: StepId.optional(),
    session: z.boolean().optional(),
  }),
);

export const CloseIssue = uiCommand("CloseIssue", z.object({}));

export const FollowPath = uiCommand(
  "FollowPath",
  z.object({ path: z.string() }),
);

export const LoadDiff = uiCommand("LoadDiff", z.object({ issueNum: IssueNum }));

export const LoadScenarios = uiCommand("LoadScenarios", z.object({}));

export const DismissNotice = uiCommand(
  "DismissNotice",
  z.object({ id: z.string() }),
);
