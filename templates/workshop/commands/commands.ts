import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  ApprovalType,
  ClaudeOptions,
  DiffStat,
  IssueBrief,
  IssueNum,
  IssueRef,
  Page,
  Repository,
  SessionTypeName,
  SidebarOptions,
  StageFailure,
  StageName,
  StepId,
  StepResult,
} from "../events/schema.ts";

export const CreateIssue = command("CreateIssue", z.object({}), { result: IssueRef });

export const WriteIssue = command(
  "WriteIssue",
  z.object({ issueNum: IssueNum, title: z.string().optional(), prompt: z.string().optional() }),
);

export const SetupWorktree = command(
  "SetupWorktree",
  z.object({
    issueNum: IssueNum,
    title: z.string().trim().optional(),
    prompt: z.string().default(""),
    claude: ClaudeOptions.default({}),
    workflow: z.string().optional(),
  }),
);

export const RunProjectCommand = command(
  "RunProjectCommand",
  z.object({ issueNum: IssueNum, stage: StageName.optional(), command: z.string().min(1) }),
  { result: StepResult },
);

export const RunAgentSession = command(
  "RunAgentSession",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    sessionType: SessionTypeName,
    name: StageName.optional(),
    session: z.enum(["last", "new"]).optional(),
    claude: ClaudeOptions.optional(),
    failure: StageFailure.optional(),
  }),
  { result: StepResult },
);

const CommitSession = z.union([z.literal("new"), StepId]);

export const RunStage = command(
  "RunStage",
  z.object({ issueNum: IssueNum, stage: StageName, session: CommitSession.optional() }),
);

export const RequestApproval = command(
  "RequestApproval",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    type: ApprovalType.default("default"),
    preview: z.string().min(1).optional(),
  }),
);

export const ApproveStage = command(
  "ApproveStage",
  z.object({ issueNum: IssueNum, stage: StageName }),
  { result: StepResult },
);

const Failure = z.object({ step: z.string(), output: z.string() });

const PromptValues = z.record(z.string(), z.string());

export const StartSession = command(
  "StartSession",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    sessionType: SessionTypeName.default("session"),
    values: PromptValues.optional(),
    prompt: z.string().optional(),
    claude: ClaudeOptions.optional(),
    failure: Failure.optional(),
    forStep: StepId.optional(),
  }),
  { result: StepResult },
);

export const ResumeSession = command(
  "ResumeSession",
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    sessionId: z.string().min(1),
    claude: ClaudeOptions.optional(),
    prompt: z.string().trim().min(1).optional(),
    sessionType: SessionTypeName.optional(),
    values: PromptValues.optional(),
    failure: Failure.optional(),
    forStep: StepId.optional(),
  }),
  { result: StepResult },
);

export const CommitIssue = command(
  "CommitIssue",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    sessionType: SessionTypeName,
    session: CommitSession.optional(),
  }),
  { result: StepResult },
);

export const UpsertPlan = command(
  "UpsertPlan",
  z
    .object({ issueNum: IssueNum, plan: z.string().trim().min(1) })
    .describe(
      "Save the whole implementation plan for the issue this session works on, replacing any earlier one. Call it again with the whole revised plan after every change.",
    ),
);

export const StopRuns = command("StopRuns", z.object({ runIds: z.array(z.string()) }));

export const PreviewIssue = command("PreviewIssue", z.object({ issueNum: IssueNum }));

export const MergeIssue = command(
  "MergeIssue",
  z.object({ issueNum: IssueNum, stage: StageName.optional(), command: z.string().min(1) }),
);

export const RecordTurnChanges = command("RecordTurnChanges", z.object({ runId: z.string() }));

export const DeleteIssue = command("DeleteIssue", z.object({ issueNum: IssueNum }));

export const SetSidebarOptions = command("SetSidebarOptions", SidebarOptions.partial());

export const ReadRepository = query("ReadRepository", z.object({}), { result: Repository });

export const ReadDiff = query("ReadDiff", z.object({ issueNum: IssueNum }), { result: DiffStat });

export const GetIssue = query(
  "GetIssue",
  z
    .object({ issueNum: IssueNum })
    .describe(
      "Read an issue: its text, the plan saved for it when there is one, and what has happened to it so far, oldest first.",
    ),
  { result: IssueBrief },
);

export const NewIssue = uiCommand("NewIssue", z.object({}));
export const SelectIssue = uiCommand(
  "SelectIssue",
  z.object({
    issueNum: IssueNum,
    page: Page.optional(),
    stage: StageName.optional(),
    stepId: StepId.optional(),
  }),
);
export const CloseIssueView = uiCommand("CloseIssueView", z.object({}));
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const LoadDiff = uiCommand("LoadDiff", z.object({ issueNum: IssueNum }));
export const DiscardIssue = uiCommand(
  "DiscardIssue",
  z.object({ issueNum: IssueNum, runIds: z.array(z.string()) }),
);
export const RestartSession = uiCommand(
  "RestartSession",
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    sessionId: z.string().min(1),
    claude: ClaudeOptions.optional(),
    runIds: z.array(z.string()),
  }),
);
export const OpenSession = uiCommand(
  "OpenSession",
  z.object({
    issueNum: IssueNum,
    stage: StageName.optional(),
    claude: ClaudeOptions.optional(),
  }),
);
export const RestartStep = uiCommand(
  "RestartStep",
  z.object({ issueNum: IssueNum, step: StageName, runIds: z.array(z.string()) }),
);
export const DismissNotice = uiCommand("DismissNotice", z.object({ id: z.string() }));
