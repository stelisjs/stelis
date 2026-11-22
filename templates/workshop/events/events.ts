import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  ClaudeOptions,
  IssueNum,
  Page,
  Repository,
  ScenarioScreenshots,
  SidebarOptions,
  Sketches,
  SlideElements,
  SlideNum,
  SlidePlan,
  SlideTitle,
  StageName,
  StepId,
  StepKind,
  StepResult,
  Workflow,
} from "./schema.ts";
import type { IssueState } from "../projections/issueProjection.ts";

export const IssueCreated = event(
  "IssueCreated",
  z.object({
    issueNum: IssueNum,
    dependencyOf: IssueNum.optional(),
  }),
  {
    version: 2,
    upcast: { 1: ({ parent, ...rest }) => ({ ...rest, dependencyOf: parent }) },
  },
);

export const IssueParentSet = event(
  "IssueParentSet",
  z.object({ issueNum: IssueNum, parent: IssueNum.optional() }),
);

export const IssueDependencyAdded = event(
  "IssueDependencyAdded",
  z.object({ issueNum: IssueNum, dependsOn: IssueNum }),
);

export const IssueDependencyRemoved = event(
  "IssueDependencyRemoved",
  z.object({ issueNum: IssueNum, dependsOn: IssueNum }),
);

export const IssueWritten = event(
  "IssueWritten",
  z.object({
    issueNum: IssueNum,
    prompt: z.string().optional(),
    title: z.string().optional(),
  }),
);

export const WorktreeCreated = event(
  "WorktreeCreated",
  z.object({
    issueNum: IssueNum,
    prompt: z.string(),
    title: z.string(),
    branch: z.string(),
    worktree: z.string(),
    base: z.string(),
    claude: ClaudeOptions,
    workflow: Workflow,
  }),
);

export const IssueStarted = event(
  "IssueStarted",
  z.object({
    issueNum: IssueNum,
    prompt: z.string(),
    title: z.string(),
    claude: ClaudeOptions,
    workflow: Workflow,
  }),
);

export const StepStarted = event(
  "StepStarted",
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    step: z.string(),
    kind: StepKind,
    name: z.string().optional(),
    prompt: z.string().optional(),
    claude: ClaudeOptions.optional(),
    stage: z.string().optional(),
    forStep: StepId.optional(),
  }),
);

export const StepEnded = event(
  "StepEnded",
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    outcome: StepResult.shape.outcome,
    output: z.string().optional(),
    sha: z.string().optional(),
    message: z.string().optional(),
  }),
);

export const StageEnded = event(
  "StageEnded",
  z.object({
    issueNum: IssueNum,
    stage: StageName,
    outcome: StepResult.shape.outcome,
    output: z.string().optional(),
  }),
);

export const PlanUpserted = event(
  "PlanUpserted",
  z.object({ issueNum: IssueNum, plan: z.string(), sketches: Sketches }),
  { version: 2, upcast: { 1: (plan) => ({ ...plan, sketches: {} }) } },
);

export const MarkdownUpserted = event(
  "MarkdownUpserted",
  z.object({ issueNum: IssueNum, markdown: z.string(), sketches: Sketches }),
);

export const SlideAdded = event(
  "SlideAdded",
  z.object({
    issueNum: IssueNum,
    slide: SlideNum,
    title: SlideTitle,
    plan: SlidePlan,
    elements: SlideElements,
  }),
);

export const SlideUpdated = event(
  "SlideUpdated",
  z.object({
    issueNum: IssueNum,
    slide: SlideNum,
    title: SlideTitle.optional(),
    plan: SlidePlan.optional(),
    elements: SlideElements.optional(),
  }),
);

export const SlideDeleted = event(
  "SlideDeleted",
  z.object({ issueNum: IssueNum, slide: SlideNum }),
);

export const IssueRebased = event(
  "IssueRebased",
  z.object({ issueNum: IssueNum, base: z.string() }),
);

export const PreviewStarted = event(
  "PreviewStarted",
  z.object({ issueNum: IssueNum }),
);

export const MergeStarted = event(
  "MergeStarted",
  z.object({ issueNum: IssueNum, into: z.string() }),
);

export const IssueMerged = event(
  "IssueMerged",
  z.object({ issueNum: IssueNum, head: z.string(), sha: z.string() }),
);

export const MergeFailed = event(
  "MergeFailed",
  z.object({ issueNum: IssueNum, reason: z.string() }),
);

export const WorktreeSnapshotTaken = event(
  "WorktreeSnapshotTaken",
  z.object({ issueNum: IssueNum, snapshot: z.string() }),
);

export const TurnChangesRecorded = event(
  "TurnChangesRecorded",
  z.object({ runId: z.string(), changes: z.string() }),
);

export const IssueMarkedDone = event(
  "IssueMarkedDone",
  z.object({ issueNum: IssueNum }),
);

export const IssueDeleted = event(
  "IssueDeleted",
  z.object({ issueNum: IssueNum }),
);

export const SidebarOptionsChanged = event(
  "SidebarOptionsChanged",
  SidebarOptions.partial(),
);

export const RepositoryRead = uiEvent("RepositoryRead", Repository);
export const DiffRead = uiEvent(
  "DiffRead",
  z.object({
    added: z.number().int(),
    removed: z.number().int(),
    issueNum: IssueNum,
  }),
);
export const ScreenshotsRead = uiEvent(
  "ScreenshotsRead",
  z.object({ issueNum: IssueNum, scenarios: z.array(ScenarioScreenshots) }),
);
export const ScreenshotRead = uiEvent(
  "ScreenshotRead",
  z.object({ issueNum: IssueNum, file: z.string(), url: z.string() }),
);
export const IssueSelected = uiEvent(
  "IssueSelected",
  z.object({
    issueNum: IssueNum,
    page: Page.optional(),
    stage: StageName.optional(),
    stepId: StepId.optional(),
  }),
);
export const IssueViewClosed = uiEvent("IssueViewClosed", z.object({}));
export const IssueLoading = uiEvent(
  "IssueLoading",
  z.object({ issueNum: IssueNum }),
);
export const IssueLoaded = uiEvent(
  "IssueLoaded",
  z.object({ issueNum: IssueNum, state: z.custom<IssueState>() }),
);
export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ reason: z.string() }),
);
export const NoticeDismissed = uiEvent(
  "NoticeDismissed",
  z.object({ id: z.string() }),
);
