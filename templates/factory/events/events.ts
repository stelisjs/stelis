import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  FileDiff,
  IssueNum,
  IssueThread,
  ScenarioInfo,
  StageModels,
  StageName,
  StepId,
  Tags,
} from "./schema.ts";

export const IssueCreated = event(
  "IssueCreated",
  z.object({ issueNum: IssueNum, thread: IssueThread.optional() }),
);

export const IssueWritten = event(
  "IssueWritten",
  z.object({
    issueNum: IssueNum,
    title: z.string().optional(),
    prompt: z.string().optional(),
  }),
);

export const IssueStarted = event(
  "IssueStarted",
  z.object({
    issueNum: IssueNum,
    stages: z.array(StageName).min(1),
    models: StageModels,
    branch: z.string(),
    worktree: z.string(),
  }),
);

export const IssueTagged = event(
  "IssueTagged",
  z.object({ issueNum: IssueNum, tags: Tags }),
);

export const PlanUpserted = event(
  "PlanUpserted",
  z.object({ issueNum: IssueNum, plan: z.string() }),
);

export const IssueMerged = event(
  "IssueMerged",
  z.object({ issueNum: IssueNum, base: z.string(), sha: z.string() }),
  { version: 2, upcast: { 1: (merged) => ({ ...merged, base: merged.sha }) } },
);

export const IssueDeleted = event(
  "IssueDeleted",
  z.object({ issueNum: IssueNum }),
);

export const SuggestionApproved = event(
  "SuggestionApproved",
  z.object({ suggestion: z.string(), issueNum: IssueNum }),
);

export const IssueOpened = uiEvent(
  "IssueOpened",
  z.object({
    issueNum: IssueNum,
    stepId: StepId.optional(),
    session: z.boolean().optional(),
  }),
);

export const IssueClosed = uiEvent("IssueClosed", z.object({}));

export const DraftOpened = uiEvent("DraftOpened", z.object({}));

export const DiffRead = uiEvent(
  "DiffRead",
  z.object({ issueNum: IssueNum, files: z.array(FileDiff) }),
);

export const ScenariosRead = uiEvent(
  "ScenariosRead",
  z.object({ scenarios: z.array(ScenarioInfo) }),
);

export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ id: z.string(), reason: z.string() }),
);

export const NoticeDismissed = uiEvent(
  "NoticeDismissed",
  z.object({ id: z.string() }),
);
