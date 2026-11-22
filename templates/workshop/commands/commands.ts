import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  ApprovalType,
  ClaudeOptions,
  DiffStat,
  IssueBrief,
  IssueNum,
  IssueRef,
  Page,
  Repository,
  ScreenshotImage,
  Screenshots,
  SessionTypeName,
  SidebarOptions,
  Sketches,
  Slide,
  SlideElements,
  SlideNum,
  SlidePlan,
  SlideTitle,
  StageFailure,
  StageName,
  StepId,
  StepResult,
} from "../events/schema.ts";
import type { IssueState } from "../projections/issueProjection.ts";

export const CreateIssue = command(
  "CreateIssue",
  z.object({
    dependencyOf: IssueNum.optional().describe(
      "The issue that depends on the new one. The new issue is solved first.",
    ),
  }),
  { result: IssueRef },
);

export const AddIssueDependency = command(
  "AddIssueDependency",
  z
    .object({ issueNum: IssueNum, dependsOn: IssueNum })
    .describe(
      "Make `issueNum` depend on `dependsOn`: `dependsOn` is solved first and goes under `issueNum`. An issue is a dependency of one issue at a time, so this moves `dependsOn` away from any other issue.",
    ),
);

export const RemoveIssueDependency = command(
  "RemoveIssueDependency",
  z
    .object({ issueNum: IssueNum, dependsOn: IssueNum })
    .describe(
      "Make `issueNum` no longer depend on `dependsOn`. `dependsOn` becomes a top-level issue.",
    ),
);

export const WriteIssue = command(
  "WriteIssue",
  z.object({
    issueNum: IssueNum,
    title: z.string().optional(),
    prompt: z.string().optional(),
  }),
);

export const WriteIssueTitle = command(
  "WriteIssueTitle",
  z.object({ issueNum: IssueNum, title: z.string().trim().min(1) }),
);

export const UpdateIssueTitle = command(
  "UpdateIssueTitle",
  z.object({ issueNum: IssueNum }),
);

export const SetupWorktree = command(
  "SetupWorktree",
  z.object({
    issueNum: IssueNum,
    title: z.string().trim().optional(),
    prompt: z.string().default(""),
    claude: ClaudeOptions.default({}),
    workflow: z.string().optional(),
  }),
);

export const RunProjectCommand = command(
  "RunProjectCommand",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    command: z.string().min(1),
  }),
  { result: StepResult },
);

const PromptValues = z.record(z.string(), z.string());

const ResumedSession = z.object({
  stepId: StepId,
  sessionId: z.string().min(1),
});

export const RunIssueSession = command(
  "RunIssueSession",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional().describe(
      "The stage it runs; its turn end ends the stage.",
    ),
    sessionType: SessionTypeName.optional(),
    name: StageName.optional(),
    session: ResumedSession.optional(),
    claude: ClaudeOptions.optional(),
    prompt: z
      .string()
      .optional()
      .describe("Sent in place of the type's prompt."),
    values: PromptValues.optional(),
    failure: StageFailure.optional(),
    forStep: StepId.optional(),
  }),
  { result: StepResult },
);

const ServingSession = z.union([z.literal("new"), StepId]);

export const RunStage = command(
  "RunStage",
  z.object({
    issueNum: IssueNum,
    stage: StageName,
    session: z.literal("new").optional(),
  }),
);

export const RequestApproval = command(
  "RequestApproval",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    type: ApprovalType.default("default"),
    preview: z.string().min(1).optional(),
  }),
);

export const ApproveStage = command(
  "ApproveStage",
  z.object({ issueNum: IssueNum, stage: StageName }),
  { result: StepResult },
);

export const CommitIssue = command(
  "CommitIssue",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    sessionType: SessionTypeName,
    session: ServingSession.optional(),
  }),
  { result: StepResult },
);

export const RecordScreenshots = command(
  "RecordScreenshots",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    sessionType: SessionTypeName,
    session: ServingSession.optional(),
    claude: ClaudeOptions.optional(),
  }),
  { result: StepResult },
);

export const UpsertPlan = command(
  "UpsertPlan",
  z
    .object({
      issueNum: IssueNum,
      plan: z
        .string()
        .trim()
        .min(1)
        .describe(
          "The whole plan in markdown. A fenced code block with the language excalidraw and a sketch's name as its only line draws that sketch in its place.",
        ),
      sketches: Sketches.optional().describe(
        "Sketches by name. A name given here replaces the sketch saved under it; the ones left out keep what was saved before. Every name the plan draws must have a sketch.",
      ),
    })
    .describe(
      "Save the whole implementation plan for the issue this session works on, replacing any earlier one. Call it again with the whole revised plan after every change.",
    ),
);

export const UpsertMarkdown = command(
  "UpsertMarkdown",
  z
    .object({
      issueNum: IssueNum,
      markdown: z
        .string()
        .trim()
        .min(1)
        .describe(
          "The whole document. A fenced code block with the language excalidraw and a sketch's name as its only line draws that sketch in its place.",
        ),
      sketches: Sketches.optional().describe(
        "Sketches by name. A name given here replaces the sketch saved under it; the ones left out keep what was saved before. Every name the markdown draws must have a sketch.",
      ),
    })
    .describe(
      "Save the whole markdown document for the issue this session works on, replacing any earlier one. Call it again with the whole revised document after every change.",
    ),
);

export const AddSlide = command(
  "AddSlide",
  z
    .object({
      issueNum: IssueNum,
      slide: SlideNum.optional().describe(
        "Where to put it; after the last slide when left out.",
      ),
      title: SlideTitle,
      plan: SlidePlan,
      elements: SlideElements,
    })
    .describe("Add a slide to the sketch of the issue this session works on."),
  { result: z.object({ slide: SlideNum }) },
);

export const UpdateSlide = command(
  "UpdateSlide",
  z
    .object({
      issueNum: IssueNum,
      slide: SlideNum,
      title: SlideTitle.optional(),
      plan: SlidePlan.optional(),
      elements: SlideElements.optional(),
    })
    .describe("Replace any of a slide's title, explanation and elements."),
);

export const DeleteSlide = command(
  "DeleteSlide",
  z
    .object({ issueNum: IssueNum, slide: SlideNum })
    .describe(
      "Delete a slide from the sketch; the slides after it move up one place.",
    ),
);

export const StopRuns = command(
  "StopRuns",
  z.object({ runIds: z.array(z.string()) }),
);

export const PreviewIssue = command(
  "PreviewIssue",
  z.object({ issueNum: IssueNum }),
);

export const MergeIssue = command(
  "MergeIssue",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    command: z.string().min(1),
  }),
);

export const RecordTurnChanges = command(
  "RecordTurnChanges",
  z.object({ runId: z.string() }),
);

export const MarkIssueDone = command(
  "MarkIssueDone",
  z.object({ issueNum: IssueNum }),
);

export const DeleteIssue = command(
  "DeleteIssue",
  z.object({ issueNum: IssueNum }),
);

const Duplicate = z.object({
  issueNum: IssueNum,
  workflow: z.string().optional(),
  close: z.boolean().default(true),
  replace: z.boolean().default(true),
});

export const DuplicateIssue = command("DuplicateIssue", Duplicate, {
  result: IssueRef,
});

export const SetSidebarOptions = command(
  "SetSidebarOptions",
  SidebarOptions.partial(),
);

export const ReadRepository = query("ReadRepository", z.object({}), {
  result: Repository,
});

export const ReadDiff = query("ReadDiff", z.object({ issueNum: IssueNum }), {
  result: DiffStat,
});

const ScreenshotFile = z.object({
  issueNum: IssueNum,
  file: z.string().min(1),
});

export const ReadScreenshots = query(
  "ReadScreenshots",
  z.object({ issueNum: IssueNum }),
  {
    result: Screenshots,
  },
);

export const ReadScreenshot = query("ReadScreenshot", ScreenshotFile, {
  result: ScreenshotImage,
});

export const GetIssue = query(
  "GetIssue",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Read an issue: its title, its text, the plan saved for it when there is one, and what has happened to it so far, oldest first.",
    ),
  { result: IssueBrief },
);

export const GetSlides = query(
  "GetSlides",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Read the slides of the issue's sketch, in order, each with its title, explanation and elements.",
    ),
  { result: z.object({ slides: z.array(Slide) }) },
);

export const ReadIssue = query("ReadIssue", z.object({ issueNum: IssueNum }), {
  result: z.object({ state: z.custom<IssueState>() }),
});

export const NewIssue = uiCommand(
  "NewIssue",
  z.object({ dependencyOf: IssueNum.optional() }),
);
export const SelectIssue = uiCommand(
  "SelectIssue",
  z.object({
    issueNum: IssueNum,
    page: Page.optional(),
    stage: StageName.optional(),
    stepId: StepId.optional(),
  }),
);
export const StartOver = uiCommand("StartOver", Duplicate);
export const CloseIssueView = uiCommand("CloseIssueView", z.object({}));
export const LoadIssue = uiCommand(
  "LoadIssue",
  z.object({ issueNum: IssueNum }),
);
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const LoadDiff = uiCommand("LoadDiff", z.object({ issueNum: IssueNum }));
export const LoadScreenshots = uiCommand(
  "LoadScreenshots",
  z.object({ issueNum: IssueNum }),
);
export const LoadScreenshot = uiCommand("LoadScreenshot", ScreenshotFile);
export const DiscardIssue = uiCommand(
  "DiscardIssue",
  z.object({ issueNum: IssueNum, runIds: z.array(z.string()) }),
);
export const RestartSession = uiCommand(
  "RestartSession",
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    sessionId: z.string().min(1),
    claude: ClaudeOptions.optional(),
    runIds: z.array(z.string()),
  }),
);
export const OpenSession = uiCommand(
  "OpenSession",
  z.object({ issueNum: IssueNum }),
);
export const RestartStep = uiCommand(
  "RestartStep",
  z.object({
    issueNum: IssueNum,
    step: StageName,
    runIds: z.array(z.string()),
  }),
);
export const DismissNotice = uiCommand(
  "DismissNotice",
  z.object({ id: z.string() }),
);
