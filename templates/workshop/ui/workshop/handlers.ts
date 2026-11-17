import { defineUiHandler } from "stelisjs/events";
import {
  CloseIssueView,
  CreateIssue,
  DeleteIssue,
  DiscardIssue,
  DismissNotice,
  LoadDiff,
  LoadRepository,
  NewIssue,
  OpenSession,
  ReadDiff,
  ReadRepository,
  RestartSession,
  RestartStep,
  RunIssueSession,
  RunStage,
  SelectIssue,
  StopRuns,
} from "../../commands/commands.ts";
import { IssueRef } from "../../events/schema.ts";
import {
  DiffRead,
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
} from "../../events/events.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const outcome = await sendCommand(CreateIssue.create(payload));
    if (outcome.status === "done") {
      await emit(IssueSelected.create(IssueRef.parse(outcome.result)));
    }
  },
});

export const selectIssue = defineUiHandler({
  trigger: SelectIssue,
  handler: async ({ payload }, { emit }) => {
    await emit(IssueSelected.create(payload));
  },
});

export const openSession = defineUiHandler({
  trigger: OpenSession,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const { issueNum, stage, claude } = payload;
    const sent = await sendCommand(RunIssueSession.create({ issueNum, forStage: stage, claude }), {
      await: false,
    });
    await emit(IssueSelected.create({ issueNum: payload.issueNum, stepId: sent.id }));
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

export const discardIssue = defineUiHandler({
  trigger: DiscardIssue,
  handler: async ({ payload: { issueNum, runIds } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") {
      return;
    }
    await sendCommand(DeleteIssue.create({ issueNum }));
  },
});

export const restartSession = defineUiHandler({
  trigger: RestartSession,
  handler: async (
    { payload: { runIds, issueNum, stepId, sessionId, claude } },
    { sendCommand },
  ) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") {
      return;
    }
    const resumed = { issueNum, session: { stepId, sessionId }, claude, prompt: "" };
    await sendCommand(RunIssueSession.create(resumed), { await: false });
  },
});

export const restartStep = defineUiHandler({
  trigger: RestartStep,
  handler: async ({ payload: { runIds, issueNum, step } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }));
    if (stopped.status !== "done") {
      return;
    }
    await sendCommand(RunStage.create({ issueNum, stage: step }), { await: false });
  },
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});
