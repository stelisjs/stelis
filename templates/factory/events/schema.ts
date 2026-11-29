import type { CommandDef } from "stelisjs";
import { z } from "zod";

export const ISSUES_CHANNEL = "issues";

export const IssueNum = z.number().int().positive();

export const IssueRef = z.object({ issueNum: IssueNum });

export const IssueThread = z.object({
  channelId: z.string(),
  threadId: z.string(),
});
export type IssueThread = z.infer<typeof IssueThread>;
export type IssueRef = z.infer<typeof IssueRef>;

export const StepId = z.string().min(1);

export const StepRef = z.object({ issueNum: IssueNum, stepId: StepId });
export type StepRef = z.infer<typeof StepRef>;

export const StageName = z.enum([
  "Setup",
  "Plan",
  "Implement",
  "Simplify",
  "Review",
  "Format",
  "Lint",
  "Test",
  "Commit",
  "Merge",
]);
export type StageName = z.infer<typeof StageName>;

export const StageOutcome = z.enum([
  "succeeded",
  "failed",
  "stopped",
  "waiting-approval",
]);
export type StageOutcome = z.infer<typeof StageOutcome>;

export const StageEntry = z.object({
  issueNum: IssueNum,
  stepId: StepId,
  stage: StageName,
  status: z.enum(["started", ...StageOutcome.options]),
});
export type StageEntry = z.infer<typeof StageEntry>;

export const StageModels = z.partialRecord(StageName, z.string().min(1));
export type StageModels = z.infer<typeof StageModels>;

export type StageCommand = CommandDef<StageName, typeof IssueRef>;

export const StagePrompt = z
  .string()
  .trim()
  .min(1)
  .optional()
  .describe("Sent to the session in place of the stage's own prompt.");

export const StageSession = z
  .string()
  .min(1)
  .optional()
  .describe(
    "The `session` of an earlier step of the issue, to continue that session instead of opening a new one.",
  );

export const StepStatus = z.enum(["running", "done", "failed"]);
export type StepStatus = z.infer<typeof StepStatus>;

export const IssueStatus = z.enum([
  "new",
  "running",
  "waiting-approval",
  "failed",
  "stopped",
  "merged",
]);
export type IssueStatus = z.infer<typeof IssueStatus>;

export const Tag = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(30)
  .describe("A short lowercase label, such as `chat` or `server error`.");

export const Tags = z.array(Tag);

export const IssueBrief = z.object({
  title: z.string(),
  text: z.string(),
  status: IssueStatus,
  tags: Tags,
  stages: z.array(StageName),
  plan: z.string().optional(),
  steps: z.array(
    z.object({
      id: StepId,
      stage: StageName,
      status: StepStatus,
      startedAt: z.string(),
      endedAt: z.string().optional(),
      session: z.string().optional(),
      sha: z.string().optional(),
      message: z.string().optional(),
    }),
  ),
});

export const StepOutput = z.object({
  output: z.string(),
  message: z.string().optional(),
  cut: z
    .string()
    .optional()
    .describe("Says what was cut to fit the answer, and its full length."),
});

export const IssueSummary = z.object({
  issueNum: IssueNum,
  title: z.string(),
  status: IssueStatus,
  tags: Tags,
});
export type IssueSummary = z.infer<typeof IssueSummary>;

export const ScenarioInfo = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  stages: z.array(StageName),
});
export type ScenarioInfo = z.infer<typeof ScenarioInfo>;

export const FileDiff = z.object({ path: z.string(), patch: z.string() });
export type FileDiff = z.infer<typeof FileDiff>;

export const Diff = z.object({ files: z.array(FileDiff) });
