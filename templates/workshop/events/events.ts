import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  ClaudeOptions,
  DiffStat,
  IssueLocation,
  IssueNum,
  Repository,
  SessionKind,
  SessionRef,
  SidebarOptions,
  StageRef,
} from "./schema.ts";

export const IssueCreated = event(
  "IssueCreated",
  z.object({
    issueNum: IssueNum,
    createdAt: z.iso.datetime(),
  }),
);

export const IssueWritten = event(
  "IssueWritten",
  z.object({
    issueNum: IssueNum,
    prompt: z.string(),
    title: z.string(),
    writtenAt: z.iso.datetime(),
  }),
);

export const ImplementationStarted = event(
  "ImplementationStarted",
  z.object({
    issueNum: IssueNum,
    prompt: z.string(),
    title: z.string(),
    branch: z.string(),
    worktree: z.string(),
    base: z.string(),
    claude: ClaudeOptions,
    startedAt: z.iso.datetime(),
  }),
);

export const SessionStarted = event(
  "SessionStarted",
  SessionRef.extend({
    kind: SessionKind,
    prompt: z.string().optional(),
    claude: ClaudeOptions,
    startedAt: z.iso.datetime(),
  }),
);

export const SessionResumed = event(
  "SessionResumed",
  SessionRef.extend({
    prompt: z.string().optional(),
    resumedAt: z.iso.datetime(),
  }),
);

export const SessionRunStarted = event(
  "SessionRunStarted",
  SessionRef.extend({
    runId: z.string(),
    sessionId: z.string().optional(),
    onto: z.string().optional(),
  }),
);

export const SessionEnded = event(
  "SessionEnded",
  SessionRef.extend({
    outcome: z.enum(["done", "failed"]),
    output: z.string().optional(),
    endedAt: z.iso.datetime(),
  }),
);

export const StageStarted = event("StageStarted", StageRef.extend({ startedAt: z.iso.datetime() }));

export const StageRunStarted = event(
  "StageRunStarted",
  StageRef.extend({
    runId: z.string(),
    sessionId: z.string().optional(),
  }),
);

export const StageEnded = event(
  "StageEnded",
  StageRef.extend({
    outcome: z.enum(["done", "failed", "skipped"]),
    output: z.string().optional(),
    log: z.string().optional(),
    sha: z.string().optional(),
    endedAt: z.iso.datetime(),
  }),
);

export const IssueRebased = event(
  "IssueRebased",
  z.object({
    issueNum: IssueNum,
    onto: z.string(),
    base: z.string(),
    sha: z.string(),
    rebasedAt: z.iso.datetime(),
  }),
);

export const PreviewStarted = event(
  "PreviewStarted",
  z.object({ issueNum: IssueNum, startedAt: z.iso.datetime() }),
);

export const PreviewRunStarted = event(
  "PreviewRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string() }),
);

export const TrunkMoved = event("TrunkMoved", z.object({ sha: z.string(), at: z.iso.datetime() }));

export const MergeChecked = event(
  "MergeChecked",
  z.object({
    issueNum: IssueNum,
    onto: z.string(),
    sha: z.string(),
    head: z.string(),
    mergeable: z.boolean(),
    checkedAt: z.iso.datetime(),
  }),
);

export const MergeStarted = event(
  "MergeStarted",
  z.object({
    issueNum: IssueNum,
    into: z.string(),
    checkout: z.string(),
    startedAt: z.iso.datetime(),
  }),
);

export const MergeRunStarted = event(
  "MergeRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string() }),
);

export const IssueMerged = event(
  "IssueMerged",
  z.object({ issueNum: IssueNum, head: z.string(), sha: z.string(), mergedAt: z.iso.datetime() }),
);

export const MergeFailed = event(
  "MergeFailed",
  z.object({ issueNum: IssueNum, reason: z.string() }),
);

export const TurnEnded = event(
  "TurnEnded",
  z.object({ sessionId: z.string(), message: z.string().optional() }),
);

export const IssueDeleted = event(
  "IssueDeleted",
  z.object({ issueNum: IssueNum, deletedAt: z.iso.datetime() }),
);

export const SidebarOptionsChanged = event("SidebarOptionsChanged", SidebarOptions.partial());

export const RepositoryRead = uiEvent("RepositoryRead", Repository);
export const DiffRead = uiEvent("DiffRead", DiffStat.extend({ issueNum: IssueNum }));
export const IssueSelected = uiEvent("IssueSelected", IssueLocation);
export const IssueViewClosed = uiEvent("IssueViewClosed", z.object({}));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const NoticeDismissed = uiEvent("NoticeDismissed", z.object({ id: z.string() }));
