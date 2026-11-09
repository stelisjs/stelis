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

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });

export const SessionNum = z.number().int().positive();

export const SessionRef = IssueRef.extend({ sessionNum: SessionNum });

export const SessionKind = z.enum(["implement", "empty", "rebase"]);
export type SessionKind = z.infer<typeof SessionKind>;

export const StageName = z.enum(["setup", "format", "lint", "test", "commit"]);
export type StageName = z.infer<typeof StageName>;

export const StageRef = IssueRef.extend({ stage: StageName });

export const CheckedStage = z.enum(["format", "lint", "test", "commit"]);
export type CheckedStage = z.infer<typeof CheckedStage>;

export const Step = z.enum([
  "issue",
  "setup",
  "format",
  "lint",
  "test",
  "review",
  "commit",
  "rebase",
  "merge",
]);
export type Step = z.infer<typeof Step>;

export const IssueLocation = IssueRef.extend({
  step: Step.optional(),
  sessionNum: SessionNum.optional(),
});
export type IssueLocation = z.infer<typeof IssueLocation>;

export const SidebarOptions = z.object({
  commits: z.boolean(),
  grouped: z.boolean(),
});
export type SidebarOptions = z.infer<typeof SidebarOptions>;
