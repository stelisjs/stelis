import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import { ClaudeOptions, IssueLocation, IssueNum, IssueRef, Repository } from "../events/schema.ts";

const From = z.object({ parent: IssueNum.optional(), base: z.string().optional() });

export const CreateIssue = command("CreateIssue", From, { result: IssueRef });

export const WriteIssue = command(
  "WriteIssue",
  z.object({ issueNum: IssueNum, title: z.string(), prompt: z.string() }),
);

export const ImplementIssue = command(
  "ImplementIssue",
  z.object({
    issueNum: IssueNum,
    title: z.string().trim().min(1),
    prompt: z.string().default(""),
    claude: ClaudeOptions.default({}),
  }),
);

export const ReopenImplementation = command(
  "ReopenImplementation",
  z.object({ issueNum: IssueNum, newSession: z.boolean() }),
);

export const ReopenWithPrompt = command(
  "ReopenWithPrompt",
  z.object({
    issueNum: IssueNum,
    stage: z.enum(["implementer"]),
    prompt: z.string().trim().min(1),
  }),
);

export const PreviewIssue = command("PreviewIssue", IssueRef);

export const RebaseIssue = command("RebaseIssue", IssueRef);

export const ResolveConflict = command("ResolveConflict", IssueRef);

export const AbortRebase = command("AbortRebase", IssueRef);

export const CommitIssue = command("CommitIssue", IssueRef);

export const MergeIssue = command("MergeIssue", IssueRef);

export const EndTurn = command(
  "EndTurn",
  z.object({ session_id: z.string(), last_assistant_message: z.string().optional() }),
);

export const DeleteIssue = command("DeleteIssue", IssueRef);

export const ReadRepository = query("ReadRepository", z.object({}), { result: Repository });

export const NewIssue = uiCommand("NewIssue", From);
export const SelectIssue = uiCommand("SelectIssue", IssueLocation);
export const CloseIssueView = uiCommand("CloseIssueView", z.object({}));
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const DismissError = uiCommand("DismissError", z.object({}));
