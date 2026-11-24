import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  Diff,
  IssueBrief,
  IssueNum,
  IssueRef,
  IssueSummary,
  ScenarioInfo,
  StepId,
} from "../events/schema.ts";

export const CreateIssue = command(
  "CreateIssue",
  z
    .object({})
    .describe(
      "Create an empty issue and return its `issueNum`. Write its title and text with `WriteIssue`.",
    ),
  { result: IssueRef },
);

export const WriteIssue = command(
  "WriteIssue",
  z
    .object({
      issueNum: IssueNum,
      title: z.string().optional().describe("A few words."),
      prompt: z
        .string()
        .optional()
        .describe(
          "The text of the issue in markdown: the change, and how to tell it is done.",
        ),
    })
    .describe(
      "Set the title and the text of an issue that has not started. Give only the fields to change.",
    ),
);

export const StartIssue = command(
  "StartIssue",
  z
    .object({
      issueNum: IssueNum,
      scenario: z
        .string()
        .min(1)
        .describe("The id of a scenario from `ListScenarios`."),
    })
    .describe(
      "Start the work on an issue that has a title: the scenario's stages run one after the other in a worktree of its own.",
    ),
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
  z
    .object({ issueNum: IssueNum })
    .describe("Delete an issue, with its worktree and its branch."),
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

export const ListScenarios = query(
  "ListScenarios",
  z
    .object({})
    .describe(
      "List the scenarios an issue can start with: the id, the name and what each one does.",
    ),
  { result: z.object({ scenarios: z.array(ScenarioInfo) }) },
);

export const ListIssues = query(
  "ListIssues",
  z
    .object({})
    .describe("List every issue with its number, its title and its status."),
  { result: z.object({ issues: z.array(IssueSummary) }) },
);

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

export const OpenThread = uiCommand(
  "OpenThread",
  z.object({ messageId: z.string() }),
);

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
