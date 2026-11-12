import { z } from "zod";

export const Commit = z.object({ sha: z.string(), subject: z.string(), at: z.string() });
export type Commit = z.infer<typeof Commit>;

export const Model = z.enum(["fable", "opus", "sonnet", "haiku"]);
export type Model = z.infer<typeof Model>;

export const Effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
export type Effort = z.infer<typeof Effort>;

export const PermissionMode = z.enum([
  "manual",
  "acceptEdits",
  "auto",
  "plan",
  "dontAsk",
  "bypassPermissions",
]);
export type PermissionMode = z.infer<typeof PermissionMode>;

export const ClaudeOptions = z.object({
  model: Model.optional(),
  effort: Effort.optional(),
  permissionMode: PermissionMode.optional(),
});
export type ClaudeOptions = z.infer<typeof ClaudeOptions>;

export const StepName = z.enum([
  "setup",
  "plan",
  "implement",
  "review",
  "approval",
  "empty",
  "format",
  "lint",
  "test",
  "commit",
]);
export type StepName = z.infer<typeof StepName>;

export const SessionStep = StepName.extract(["plan", "implement", "review", "empty"]);
export type SessionStep = z.infer<typeof SessionStep>;

export const ProjectCommand = StepName.extract(["setup", "format", "lint", "test"]);
export type ProjectCommand = z.infer<typeof ProjectCommand>;

export const CheckedStep = StepName.extract(["format", "lint", "test", "commit"]);
export type CheckedStep = z.infer<typeof CheckedStep>;

export const StageKind = StepName.extract(["plan", "implement", "review"]);
export type StageKind = z.infer<typeof StageKind>;

export const AgentStage = z.object({
  kind: StageKind,
  prompt: z.string().regex(/^\w+$/),
  model: Model.optional(),
  effort: Effort.optional(),
  permissionMode: PermissionMode.optional(),
});
export type AgentStage = z.infer<typeof AgentStage>;

export const ApprovalStage = z.object({ kind: z.literal("approval") });
export type ApprovalStage = z.infer<typeof ApprovalStage>;

export const CommandStage = z.object({
  kind: z.union([ProjectCommand, z.literal("preview")]),
  command: z.string().min(1),
});
export type CommandStage = z.infer<typeof CommandStage>;

export const CommitStage = z.object({
  kind: z.literal("commit"),
  prompt: z.string().regex(/^\w+$/),
});
export type CommitStage = z.infer<typeof CommitStage>;

export const MergeStage = z.object({
  kind: z.literal("merge"),
  command: z.string().min(1),
  prompt: z.string().regex(/^\w+$/),
});
export type MergeStage = z.infer<typeof MergeStage>;

export const WorkflowStage = z.union([
  AgentStage,
  ApprovalStage,
  CommandStage,
  CommitStage,
  MergeStage,
]);
export type WorkflowStage = z.infer<typeof WorkflowStage>;

export const isAgentStage = (stage: WorkflowStage): stage is AgentStage =>
  StageKind.safeParse(stage.kind).success;

export const isCommandStage = (stage: WorkflowStage): stage is CommandStage =>
  CommandStage.shape.kind.safeParse(stage.kind).success;

const approvalsFollowAgents = (stages: WorkflowStage[]) =>
  stages.every(
    (stage, at) => stage.kind !== "approval" || (at > 0 && isAgentStage(stages[at - 1]!)),
  );

const PIPELINE = ["setup", "agents", "format", "lint", "test", "preview", "commit", "merge"];

const AGENTS = PIPELINE.indexOf("agents");

function inPipelineOrder(stages: WorkflowStage[]): boolean {
  const places = stages.map((stage) => {
    const place = PIPELINE.indexOf(stage.kind);
    return place < 0 ? AGENTS : place;
  });
  return places.every((place, at) => {
    const before = places[at - 1] ?? -1;
    return place > before || (place === before && place === AGENTS);
  });
}

export const Workflow = z.object({
  name: z.string(),
  stages: z
    .array(WorkflowStage)
    .refine((stages) => stages.some(isAgentStage), "A workflow needs an agent stage.")
    .refine(approvalsFollowAgents, "An approval follows an agent stage.")
    .refine(
      inPipelineOrder,
      "Stages run in the order setup, agents, format, lint, test, preview, commit, merge.",
    ),
});
export type Workflow = z.infer<typeof Workflow>;

export const StageIndex = z.number().int().nonnegative();

export const Repository = z.object({
  path: z.string(),
  mainBranch: z.string(),
  workflows: z.array(Workflow),
  worktrees: z.array(z.string()),
  commits: z.array(Commit),
});
export type Repository = z.infer<typeof Repository>;

export const DiffStat = z.object({ added: z.number().int(), removed: z.number().int() });
export type DiffStat = z.infer<typeof DiffStat>;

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

export const Page = z.enum([
  "issue",
  "setup",
  "stage",
  "format",
  "lint",
  "test",
  "preview",
  "review",
  "commit",
  "merge",
]);
export type Page = z.infer<typeof Page>;

export const IssueLocation = z.object({
  issueNum: IssueNum,
  page: Page.optional(),
  stage: StageIndex.optional(),
  stepId: StepId.optional(),
});
export type IssueLocation = z.infer<typeof IssueLocation>;

export const SidebarOptions = z.object({
  commits: z.boolean(),
  grouped: z.boolean(),
});
export type SidebarOptions = z.infer<typeof SidebarOptions>;
