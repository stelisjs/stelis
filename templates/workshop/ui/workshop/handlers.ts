import { defineUiHandler } from "stelisjs/events";
import {
  AbortRebase,
  CancelRebase,
  CloseIssueView,
  CommitIssue,
  ContinueRebase,
  CreateIssue,
  DeleteIssue,
  DiscardIssue,
  DismissNotice,
  LoadDiff,
  LoadMergeCheck,
  LoadRepository,
  NewIssue,
  ReadDiff,
  ReadMergeCheck,
  ReadRepository,
  RestartSession,
  RestartStep,
  ResumeSession,
  RunProjectCommand,
  SelectIssue,
  StopRuns,
} from "../../commands/commands.ts";
import { IssueRef } from "../../events/schema.ts";
import {
  DiffRead,
  MergeCheckRead,
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
} from "../../events/events.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const outcome = await sendCommand(CreateIssue.create(payload));
    if (outcome.status === "done") await emit(IssueSelected.create(IssueRef.parse(outcome.result)));
  },
});

export const selectIssue = defineUiHandler({
  trigger: SelectIssue,
  handler: async ({ payload }, { emit }) => {
    await emit(IssueSelected.create(payload));
  },
});

export const closeIssueView = defineUiHandler({
  trigger: CloseIssueView,
  handler: async (_, { emit }) => {
    await emit(IssueViewClosed.create({}));
  },
});

export const loadRepository = defineUiHandler({
  trigger: LoadRepository,
  handler: async (_, { emit, query }) => {
    await emit(RepositoryRead.create(await query(ReadRepository.create({}))));
  },
});

export const loadDiff = defineUiHandler({
  trigger: LoadDiff,
  handler: async ({ payload }, { emit, query }) => {
    const diff = await query(ReadDiff.create(payload));
    await emit(DiffRead.create({ ...payload, ...diff }));
  },
});

export const loadMergeCheck = defineUiHandler({
  trigger: LoadMergeCheck,
  handler: async ({ payload }, { emit, query }) => {
    const check = await query(ReadMergeCheck.create(payload));
    await emit(MergeCheckRead.create({ ...payload, ...check }));
  },
});

export const discardIssue = defineUiHandler({
  trigger: DiscardIssue,
  handler: async ({ payload: { issueNum, runIds } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") return;
    await sendCommand(DeleteIssue.create({ issueNum }));
  },
});

export const cancelRebase = defineUiHandler({
  trigger: CancelRebase,
  handler: async ({ payload: { runIds, ...ref } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") return;
    await sendCommand(AbortRebase.create(ref));
  },
});

export const restartSession = defineUiHandler({
  trigger: RestartSession,
  handler: async ({ payload: { runIds, onto, ...session } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") return;
    await sendCommand(
      onto ? ContinueRebase.create({ ...session, onto }) : ResumeSession.create(session),
      { await: false },
    );
  },
});

export const restartStep = defineUiHandler({
  trigger: RestartStep,
  handler: async ({ payload: { runIds, issueNum, step } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") return;
    await sendCommand(
      step === "commit"
        ? CommitIssue.create({ issueNum })
        : RunProjectCommand.create({ issueNum, command: step }),
      { await: false },
    );
  },
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});
