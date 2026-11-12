import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import { ClaudeOptions, IssueNum, Page, Repository, SidebarOptions, StepId } from "./schema.ts";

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

export const WorktreeCreated = event(
  "WorktreeCreated",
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

const StepRef = z.object({ issueNum: IssueNum, stepId: StepId });

export const WorktreeSetUp = event("WorktreeSetUp", StepRef);

export const IssueImplemented = event("IssueImplemented", StepRef);

export const IssueFormatted = event("IssueFormatted", StepRef);

export const LintSucceeded = event("LintSucceeded", StepRef);

export const LintFailed = event(
  "LintFailed",
  z.object({ issueNum: IssueNum, stepId: StepId, output: z.string() }),
);

export const RebaseFailed = event(
  "RebaseFailed",
  z.object({ issueNum: IssueNum, stepId: StepId, reason: z.string() }),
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

export const MergeStarted = event(
  "MergeStarted",
  z.object({ issueNum: IssueNum, into: z.string() }),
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
export const DiffRead = uiEvent(
  "DiffRead",
  z.object({ added: z.number().int(), removed: z.number().int(), issueNum: IssueNum }),
);
export const MergeCheckRead = uiEvent(
  "MergeCheckRead",
  z.object({
    onto: z.string(),
    sha: z.string(),
    head: z.string(),
    mergeable: z.boolean(),
    issueNum: IssueNum,
  }),
);
export const IssueSelected = uiEvent(
  "IssueSelected",
  z.object({ issueNum: IssueNum, page: Page.optional(), stepId: StepId.optional() }),
);
export const IssueViewClosed = uiEvent("IssueViewClosed", z.object({}));
export const CommandFailed = uiEvent("CommandFailed", z.object({ reason: z.string() }));
export const NoticeDismissed = uiEvent("NoticeDismissed", z.object({ id: z.string() }));
