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

export const Repository = z.object({
  path: z.string(),
  mainBranch: z.string(),
  preview: z.string(),
  setup: z.string().optional(),
  format: z.string().optional(),
  lint: z.string().optional(),
  test: z.string().optional(),
  worktrees: z.array(z.string()),
  commits: z.array(Commit),
});
export type Repository = z.infer<typeof Repository>;

export const DiffStat = z.object({ added: z.number().int(), removed: z.number().int() });
export type DiffStat = z.infer<typeof DiffStat>;

export const MergeCheck = z.object({
  onto: z.string(),
  sha: z.string(),
  head: z.string(),
  mergeable: z.boolean(),
});
export type MergeCheck = z.infer<typeof MergeCheck>;

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });

export const StepName = z.enum([
  "setup",
  "implement",
  "empty",
  "rebase",
  "format",
  "lint",
  "test",
  "commit",
]);
export type StepName = z.infer<typeof StepName>;

export const SessionStep = StepName.extract(["implement", "empty", "rebase"]);
export type SessionStep = z.infer<typeof SessionStep>;

export const ProjectCommand = StepName.extract(["setup", "format", "lint", "test"]);
export type ProjectCommand = z.infer<typeof ProjectCommand>;

export const CheckedStep = StepName.extract(["format", "lint", "test", "commit"]);
export type CheckedStep = z.infer<typeof CheckedStep>;

export const RunnableStep = StepName.extract(["setup", "format", "lint", "test", "commit"]);
export type RunnableStep = z.infer<typeof RunnableStep>;

export const StepId = z.string().min(1);

export const StepResult = z.object({
  outcome: z.enum(["done", "failed", "skipped"]),
  output: z.string().optional(),
  sha: z.string().optional(),
});
export type StepResult = z.infer<typeof StepResult>;

export const Page = z.enum([
  "issue",
  "setup",
  "format",
  "lint",
  "test",
  "preview",
  "review",
  "commit",
  "rebase",
  "merge",
]);
export type Page = z.infer<typeof Page>;

export const IssueLocation = z.object({
  issueNum: IssueNum,
  page: Page.optional(),
  stepId: StepId.optional(),
});
export type IssueLocation = z.infer<typeof IssueLocation>;

export const SidebarOptions = z.object({
  commits: z.boolean(),
  grouped: z.boolean(),
});
export type SidebarOptions = z.infer<typeof SidebarOptions>;
