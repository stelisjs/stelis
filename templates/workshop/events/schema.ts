import {
  SessionEffort,
  SessionModel,
  SessionOptions,
  SessionPermissionMode,
} from "stelisjs/events";
import { z } from "zod";

export const Model = SessionModel;
export type Model = z.infer<typeof Model>;

export const Effort = SessionEffort;
export type Effort = z.infer<typeof Effort>;

export const PermissionMode = SessionPermissionMode;
export type PermissionMode = z.infer<typeof PermissionMode>;

export const ClaudeOptions = SessionOptions;
export type ClaudeOptions = z.infer<typeof ClaudeOptions>;

export const StepKind = z.enum(["agent", "command", "commit", "screenshots", "approval"]);
export type StepKind = z.infer<typeof StepKind>;

export const StageName = z.string().regex(/^\w+$/);

export const SessionTypeName = z.string().regex(/^\w+$/);

export const StageFailure = z.object({ stage: StageName, output: z.string() });
export type StageFailure = z.infer<typeof StageFailure>;

export const ApprovalType = z.enum(["default", "plan", "review"]);
export type ApprovalType = z.infer<typeof ApprovalType>;

export const StageRuns = z.enum([
  "RunProjectCommand",
  "RunIssueSession",
  "CommitIssue",
  "RecordScreenshots",
  "RequestApproval",
  "MergeIssue",
]);
export type StageRuns = z.infer<typeof StageRuns>;

export const WorkflowStage = z.object({
  name: StageName,
  runs: StageRuns,
  approval: ApprovalType.optional(),
  preview: z.string().min(1).optional(),
  claude: ClaudeOptions.optional(),
  retryable: z.boolean().optional(),
  onSuccess: StageName.optional(),
  onFail: StageName.optional(),
});
export type WorkflowStage = z.infer<typeof WorkflowStage>;

export const isRetryable = (stage: WorkflowStage) => stage.retryable !== false;

export const isAgentStage = (stage: WorkflowStage) => stage.runs === "RunIssueSession";

export const isCommandStage = (stage: WorkflowStage) => stage.runs === "RunProjectCommand";

export const isCommitStage = (stage: WorkflowStage) => stage.runs === "CommitIssue";

export const isScreenshotsStage = (stage: WorkflowStage) => stage.runs === "RecordScreenshots";

export const isMergeStage = (stage: WorkflowStage) => stage.runs === "MergeIssue";

export const isApproval = (stage: WorkflowStage) => stage.runs === "RequestApproval";

export const isAgentOrApproval = (stage: WorkflowStage) => isAgentStage(stage) || isApproval(stage);

export const Workflow = z.object({
  id: z.string().min(1),
  name: z.string(),
  stages: z.array(WorkflowStage),
});
export type Workflow = z.infer<typeof Workflow>;

export const Repository = z.object({
  path: z.string(),
  mainBranch: z.string(),
  workflows: z.array(Workflow),
  worktrees: z.array(z.string()),
});
export type Repository = z.infer<typeof Repository>;

export const DiffStat = z.object({ added: z.number().int(), removed: z.number().int() });
export type DiffStat = z.infer<typeof DiffStat>;

export const ScenarioScreenshots = z.object({
  directory: z.string(),
  name: z.string(),
  screenshots: z.array(z.object({ command: z.string(), file: z.string() })),
});
export type ScenarioScreenshots = z.infer<typeof ScenarioScreenshots>;

export const Screenshots = z.object({ scenarios: z.array(ScenarioScreenshots) });

export const ScreenshotImage = z.object({ url: z.string() });

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });

export const StepId = z.string().min(1);

export const StepResult = z.object({
  outcome: z.enum(["done", "failed", "skipped"]),
  output: z.string().optional(),
  sha: z.string().optional(),
  message: z.string().optional(),
});
export type StepResult = z.infer<typeof StepResult>;

export const Page = z.enum(["issue", "stage"]);
export type Page = z.infer<typeof Page>;

export const IssueLocation = z.object({
  issueNum: IssueNum,
  page: Page.optional(),
  stage: StageName.optional(),
  stepId: StepId.optional(),
});
export type IssueLocation = z.infer<typeof IssueLocation>;

export const SidebarOptions = z.object({
  grouped: z.boolean(),
});
export type SidebarOptions = z.infer<typeof SidebarOptions>;

export const IssueUpdate = z.object({
  time: z.string(),
  status: z.enum([
    "issue created",
    "issue updated",
    "issue started",
    "plan created",
    "plan updated",
  ]),
});
export type IssueUpdate = z.infer<typeof IssueUpdate>;

export const IssueBrief = z.object({
  title: z.string(),
  issue: z.string(),
  plan: z.string().optional(),
  updates: z.array(IssueUpdate),
});
