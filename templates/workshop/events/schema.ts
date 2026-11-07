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
  worktrees: z.array(z.string()),
  commits: z.array(Commit),
});
export type Repository = z.infer<typeof Repository>;

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });
