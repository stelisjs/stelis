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
  }),
);

export const IssueWritten = event(
  "IssueWritten",
  z.object({
    issueNum: IssueNum,
    prompt: z.string(),
    title: z.string(),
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
  }),
);

export const SessionStarted = event(
  "SessionStarted",
  SessionRef.extend({
    kind: SessionKind,
    prompt: z.string().optional(),
    claude: ClaudeOptions,
  }),
);

export const SessionResumed = event(
  "SessionResumed",
  SessionRef.extend({
    prompt: z.string().optional(),
  }),
);

export const SessionEnded = event(
  "SessionEnded",
  SessionRef.extend({
    outcome: z.enum(["done", "failed"]),
    output: z.string().optional(),
  }),
);

export const StageStarted = event("StageStarted", StageRef);

export const StageEnded = event(
  "StageEnded",
  StageRef.extend({
    outcome: z.enum(["done", "failed", "skipped"]),
    output: z.string().optional(),
    sha: z.string().optional(),
  }),
);

export const IssueRebased = event(
  "IssueRebased",
  z.object({
    issueNum: IssueNum,
    onto: z.string(),
    base: z.string(),
    sha: z.string(),
  }),
);

export const PreviewStarted = event("PreviewStarted", z.object({ issueNum: IssueNum }));

export const TrunkMoved = event("TrunkMoved", z.object({ sha: z.string() }));

export const MergeChecked = event(
  "MergeChecked",
  z.object({
    issueNum: IssueNum,
    onto: z.string(),
    sha: z.string(),
    head: z.string(),
    mergeable: z.boolean(),
  }),
);

export const MergeStarted = event(
  "MergeStarted",
  z.object({
    issueNum: IssueNum,
    into: z.string(),
    checkout: z.string(),
  }),
);

export const IssueMerged = event(
  "IssueMerged",
  z.object({ issueNum: IssueNum, head: z.string(), sha: z.string() }),
);

export const MergeFailed = event(
  "MergeFailed",
  z.object({ issueNum: IssueNum, reason: z.string() }),
);

export const TurnEnded = event(
  "TurnEnded",
  z.object({ sessionId: z.string(), message: z.string().optional() }),
);

export const IssueDeleted = event("IssueDeleted", z.object({ issueNum: IssueNum }));

export const SidebarOptionsChanged = event("SidebarOptionsChanged", SidebarOptions.partial());

export const RepositoryRead = uiEvent("RepositoryRead", Repository);
export const DiffRead = uiEvent("DiffRead", DiffStat.extend({ issueNum: IssueNum }));
export const IssueSelected = uiEvent("IssueSelected", IssueLocation);
export const IssueViewClosed = uiEvent("IssueViewClosed", z.object({}));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const NoticeDismissed = uiEvent("NoticeDismissed", z.object({ id: z.string() }));
