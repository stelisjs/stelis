import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  CheckedStep,
  ClaudeOptions,
  DiffStat,
  IssueNum,
  IssueRef,
  MergeCheck,
  Page,
  ProjectCommand,
  Repository,
  SidebarOptions,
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
  }),
  { result: StepResult },
);

export const RunProjectCommand = command(
  "RunProjectCommand",
  z.object({ issueNum: IssueNum, command: ProjectCommand }),
  { result: StepResult },
);

export const ImplementIssue = command(
  "ImplementIssue",
  z.object({ issueNum: IssueNum, claude: ClaudeOptions.optional() }),
  { result: StepResult },
);

const Failure = z.object({ step: CheckedStep, output: z.string() });

export const StartSession = command(
  "StartSession",
  z.object({
    issueNum: IssueNum,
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
    failure: Failure.optional(),
    forStep: StepId.optional(),
  }),
  { result: StepResult },
);

export const CommitIssue = command(
  "CommitIssue",
  z.object({ issueNum: IssueNum, session: StepId.optional() }),
  { result: StepResult },
);

export const RebaseIssue = command("RebaseIssue", z.object({ issueNum: IssueNum }), {
  result: StepResult,
});

export const ResolveRebase = command(
  "ResolveRebase",
  z.object({ issueNum: IssueNum, stepId: StepId, session: StepId.optional() }),
  { result: StepResult },
);

export const AbortRebase = command(
  "AbortRebase",
  z.object({ issueNum: IssueNum, stepId: StepId }),
  { result: StepResult },
);

export const StopRuns = command("StopRuns", z.object({ runIds: z.array(z.string()) }));

export const PreviewIssue = command("PreviewIssue", z.object({ issueNum: IssueNum }));

export const MergeIssue = command("MergeIssue", z.object({ issueNum: IssueNum }));

export const CheckTrunk = command("CheckTrunk", z.object({}));

export const EndTurn = command(
  "EndTurn",
  z.object({ session_id: z.string(), last_assistant_message: z.string().optional() }),
);

export const DeleteIssue = command("DeleteIssue", z.object({ issueNum: IssueNum }));

export const SetSidebarOptions = command("SetSidebarOptions", SidebarOptions.partial());

export const ReadRepository = query("ReadRepository", z.object({}), { result: Repository });

export const ReadDiff = query("ReadDiff", z.object({ issueNum: IssueNum }), { result: DiffStat });

export const ReadMergeCheck = query("ReadMergeCheck", z.object({ issueNum: IssueNum }), {
  result: MergeCheck,
});

export const NewIssue = uiCommand("NewIssue", z.object({}));
export const SelectIssue = uiCommand(
  "SelectIssue",
  z.object({ issueNum: IssueNum, page: Page.optional(), stepId: StepId.optional() }),
);
export const CloseIssueView = uiCommand("CloseIssueView", z.object({}));
export const LoadRepository = uiCommand("LoadRepository", z.object({}));
export const LoadDiff = uiCommand("LoadDiff", z.object({ issueNum: IssueNum }));
export const LoadMergeCheck = uiCommand("LoadMergeCheck", z.object({ issueNum: IssueNum }));
export const DiscardIssue = uiCommand(
  "DiscardIssue",
  z.object({ issueNum: IssueNum, runIds: z.array(z.string()) }),
);
export const CancelRebase = uiCommand(
  "CancelRebase",
  z.object({ issueNum: IssueNum, stepId: StepId, runIds: z.array(z.string()) }),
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
export const RestartStep = uiCommand(
  "RestartStep",
  z.object({ issueNum: IssueNum, step: ProjectCommand, runIds: z.array(z.string()) }),
);
export const DismissNotice = uiCommand("DismissNotice", z.object({ id: z.string() }));
