import { defineUiHandler } from "stelisjs/events";
import {
  AbortRebase,
  CancelRebase,
  CloseIssueView,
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
    const outcome = await sendCommand(CreateIssue.create(payload), { await: true });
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
    const stopped = await sendCommand(StopRuns.create({ runIds }), { await: true });
    if (stopped.status !== "done") return;
    await sendCommand(DeleteIssue.create({ issueNum }), { await: true });
  },
});

export const cancelRebase = defineUiHandler({
  trigger: CancelRebase,
  handler: async ({ payload: { runIds, ...ref } }, { sendCommand }) => {
    const stopped = await sendCommand(StopRuns.create({ runIds }), { await: true });
    if (stopped.status !== "done") return;
    await sendCommand(AbortRebase.create(ref), { await: true });
  },
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});
