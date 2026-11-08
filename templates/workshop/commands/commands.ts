import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  CheckedStage,
  ClaudeOptions,
  DiffStat,
  IssueLocation,
  IssueNum,
  IssueRef,
  Repository,
  SessionKind,
  SessionRef,
  SidebarOptions,
  StageRef,
} from "../events/schema.ts";

export const CreateIssue = command("CreateIssue", z.object({}), { result: IssueRef });

export const WriteIssue = command(
  "WriteIssue",
  z.object({ issueNum: IssueNum, title: z.string().optional(), prompt: z.string().optional() }),
);

export const ImplementIssue = command(
  "ImplementIssue",
  z.object({
    issueNum: IssueNum,
    title: z.string().trim().optional(),
    prompt: z.string().default(""),
    claude: ClaudeOptions.default({}),
  }),
);

export const StartSession = command(
  "StartSession",
  z.object({
    issueNum: IssueNum,
    kind: SessionKind,
    prompt: z.string().optional(),
    claude: ClaudeOptions.optional(),
  }),
  { result: SessionRef },
);

export const ResumeSession = command(
  "ResumeSession",
  SessionRef.extend({
    prompt: z.string().trim().min(1).optional(),
    fixing: CheckedStage.optional(),
  }),
);

export const RunStage = command("RunStage", StageRef);

export const AbortRebase = command("AbortRebase", SessionRef);

export const PreviewIssue = command("PreviewIssue", IssueRef);

export const MergeIssue = command("MergeIssue", IssueRef);

export const EndTurn = command(
  "EndTurn",
  z.object({ session_id: z.string(), last_assistant_message: z.string().optional() }),
);

export const DeleteIssue = command("DeleteIssue", IssueRef);

export const SetSidebarOptions = command("SetSidebarOptions", SidebarOptions.partial());

export const ReadRepository = query("ReadRepository", z.object({}), { result: Repository });

export const ReadDiff = query("ReadDiff", IssueRef, { result: DiffStat });

export const NewIssue = uiCommand("NewIssue", z.object({}));
export const SelectIssue = uiCommand("SelectIssue", IssueLocation);
export const CloseIssueView = uiCommand("CloseIssueView", z.object({}));
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const LoadDiff = uiCommand("LoadDiff", IssueRef);
export const DismissNotice = uiCommand("DismissNotice", z.object({ id: z.string() }));
