import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  Diff,
  IssueBrief,
  IssueNum,
  IssueRef,
  IssueSummary,
  ScenarioInfo,
  StagePrompt,
  StageSession,
  StepId,
  StepOutput,
  Tags,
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

const SuggestionId = z.string().min(1);

const IssueTitle = z.string().trim().min(1).describe("A few words.");

const IssueText = z
  .string()
  .trim()
  .min(1)
  .describe(
    "The text of the issue in markdown: the change, and how to tell it is done.",
  );

export const SuggestIssue = command(
  "SuggestIssue",
  z
    .object({ title: IssueTitle, prompt: IssueText })
    .describe(
      "Show the developer a new issue to approve. The issue is created when they approve it.",
    ),
);

export const SuggestIssueUpdate = command(
  "SuggestIssueUpdate",
  z
    .object({
      issueNum: IssueNum,
      title: IssueTitle.optional(),
      prompt: IssueText.optional(),
    })
    .refine(
      ({ title, prompt }) => title !== undefined || prompt !== undefined,
      {
        message: "Give a title, a text or both.",
      },
    )
    .describe(
      "Show the developer a new title or text for an issue that has not started. The issue is written when they approve it. Give only the fields to change.",
    ),
);

export const ApproveSuggestedIssue = command(
  "ApproveSuggestedIssue",
  z.object({
    suggestion: SuggestionId,
    title: IssueTitle,
    prompt: IssueText,
  }),
  { result: IssueRef },
);

export const ApproveSuggestedUpdate = command(
  "ApproveSuggestedUpdate",
  z.object({
    suggestion: SuggestionId,
    issueNum: IssueNum,
    title: IssueTitle.optional(),
    prompt: IssueText.optional(),
  }),
);

export const TagIssue = command(
  "TagIssue",
  z
    .object({
      issueNum: IssueNum,
      tags: Tags.describe(
        "Every tag the issue has; an empty list removes them all. Reuse the tags from `ListTags` where they fit.",
      ),
    })
    .describe("Set the tags of an issue, in any status."),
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

export const Setup = command(
  "Setup",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Run the Setup stage of a started issue: install and build in its worktree.",
    ),
);

export const Plan = command(
  "Plan",
  z
    .object({ issueNum: IssueNum, prompt: StagePrompt, session: StageSession })
    .describe(
      "Run the Plan stage of a started issue: a session writes the implementation plan and saves it.",
    ),
  { result: z.object({ message: z.string().optional() }) },
);

export const Implement = command(
  "Implement",
  z
    .object({ issueNum: IssueNum, prompt: StagePrompt, session: StageSession })
    .describe(
      "Run the Implement stage of a started issue: a session implements the issue, by its plan when it has one.",
    ),
  { result: z.object({ message: z.string().optional() }) },
);

export const Simplify = command(
  "Simplify",
  z
    .object({ issueNum: IssueNum, prompt: StagePrompt, session: StageSession })
    .describe(
      "Run the Simplify stage of a started issue: a session simplifies the issue's changes.",
    ),
  { result: z.object({ message: z.string().optional() }) },
);

export const Review = command(
  "Review",
  z
    .object({ issueNum: IssueNum, prompt: StagePrompt, session: StageSession })
    .describe(
      "Run the Review stage of a started issue: a session reviews the issue's changes and fixes what it finds.",
    ),
  { result: z.object({ message: z.string().optional() }) },
);

export const Format = command(
  "Format",
  z
    .object({ issueNum: IssueNum })
    .describe("Run the Format stage of a started issue: format its worktree."),
);

export const Lint = command(
  "Lint",
  z
    .object({ issueNum: IssueNum })
    .describe("Run the Lint stage of a started issue: lint its worktree."),
);

export const Test = command(
  "Test",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Run the Test stage of a started issue: run the tests in its worktree.",
    ),
);

export const Commit = command(
  "Commit",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Run the Commit stage of a started issue: a session commits the changes and rebases the branch onto the main branch.",
    ),
  { result: z.object({ message: z.string().optional(), sha: z.string() }) },
);

export const Merge = command(
  "Merge",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Run the Merge stage of a started issue: rebase its branch onto the main branch, fast-forward the main branch to it and mark the issue merged. A branch that is already in the main branch has nothing left to merge, and the issue is only marked.",
    ),
  { result: z.object({ sha: z.string() }) },
);

export const DeleteIssue = command(
  "DeleteIssue",
  z
    .object({ issueNum: IssueNum })
    .describe("Delete an issue, with its worktree and its branch."),
);

export const OpenInVsCode = command(
  "OpenInVsCode",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Open the worktree of a started issue in VS Code on the machine that runs the factory.",
    ),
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
      "Read an issue: its title, its text, its status, its tags, the stages of its scenario once it has started, the plan saved for it when there is one, and the steps it has been through so far, oldest first. A step gives the first three lines of its message; read its output and its full message with `ReadStepOutput`.",
    ),
  { result: IssueBrief },
);

export const ReadStepOutput = query(
  "ReadStepOutput",
  z
    .object({
      issueNum: IssueNum,
      step: StepId.describe("The `id` of a step from `GetIssue`."),
      tail: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("Give only the last n lines of the output."),
      match: z
        .string()
        .min(1)
        .optional()
        .describe(
          "Give only the lines of the output that contain this text, each with the two lines before and after it.",
        ),
    })
    .describe(
      "Read the output and the full message of one step of an issue. The answer is cut to its last 20,000 characters.",
    ),
  { result: StepOutput },
);

export const ReadDiff = query(
  "ReadDiff",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Read the changes of a started issue: the patch of each file it changes against the main branch, or of each file it merged.",
    ),
  { result: Diff },
);

export const ListScenarios = query(
  "ListScenarios",
  z
    .object({})
    .describe(
      "List the scenarios an issue can start with: the id, the name, what each one does and its stages in order.",
    ),
  { result: z.object({ scenarios: z.array(ScenarioInfo) }) },
);

export const ListIssues = query(
  "ListIssues",
  z
    .object({})
    .describe(
      "List every issue with its number, its title, its status and its tags.",
    ),
  { result: z.object({ issues: z.array(IssueSummary) }) },
);

export const ListTags = query(
  "ListTags",
  z.object({}).describe("List every tag that an issue has, in order."),
  { result: z.object({ tags: Tags }) },
);

export const NewIssue = uiCommand("NewIssue", z.object({}));

export const OpenIssue = uiCommand(
  "OpenIssue",
  z.object({
    issueNum: IssueNum,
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
