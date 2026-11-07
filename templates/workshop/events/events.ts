import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { ClaudeOptions, IssueNum, Repository } from "./schema.ts";

export const IssueCreated = event(
  "IssueCreated",
  z.object({
    issueNum: IssueNum,
    parent: IssueNum.optional(),
    base: z.string().optional(),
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

export const ImplementationReopened = event(
  "ImplementationReopened",
  z.object({
    issueNum: IssueNum,
    newSession: z.boolean(),
    prompt: z.string().optional(),
    reopenedAt: z.iso.datetime(),
  }),
);

export const ImplementationRunStarted = event(
  "ImplementationRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string(), sessionId: z.string() }),
);

export const PreviewStarted = event(
  "PreviewStarted",
  z.object({ issueNum: IssueNum, startedAt: z.iso.datetime() }),
);

export const PreviewRunStarted = event(
  "PreviewRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string() }),
);

export const RebaseStarted = event(
  "RebaseStarted",
  z.object({ issueNum: IssueNum, onto: z.string(), startedAt: z.iso.datetime() }),
);

export const RebaseRunStarted = event(
  "RebaseRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string() }),
);

export const ResolutionStarted = event(
  "ResolutionStarted",
  z.object({ issueNum: IssueNum, startedAt: z.iso.datetime() }),
);

export const ResolverRunStarted = event(
  "ResolverRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string(), sessionId: z.string() }),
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

export const RebaseAborted = event(
  "RebaseAborted",
  z.object({ issueNum: IssueNum, reason: z.string() }),
);

export const CommitStarted = event(
  "CommitStarted",
  z.object({ issueNum: IssueNum, startedAt: z.iso.datetime() }),
);

export const CommitRunStarted = event(
  "CommitRunStarted",
  z.object({ issueNum: IssueNum, runId: z.string(), sessionId: z.string() }),
);

export const IssueCommitted = event(
  "IssueCommitted",
  z.object({ issueNum: IssueNum, sha: z.string(), committedAt: z.iso.datetime() }),
);

export const CommitRejected = event(
  "CommitRejected",
  z.object({ issueNum: IssueNum, output: z.string() }),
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

export const RepositoryRead = uiEvent("RepositoryRead", Repository);
export const IssueSelected = uiEvent("IssueSelected", z.object({ issueNum: IssueNum }));
export const IssueViewClosed = uiEvent("IssueViewClosed", z.object({}));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const ErrorDismissed = uiEvent("ErrorDismissed", z.object({}));
