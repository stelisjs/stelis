import { defineUiHandler } from "stelisjs/events";
import {
  CloseIssueView,
  CreateIssue,
  DismissNotice,
  LoadRepository,
  NewIssue,
  ReadRepository,
  SelectIssue,
} from "../../commands/commands.ts";
import { IssueRef } from "../../events/schema.ts";
import {
  NoticeDismissed,
  RepositoryRead,
  IssueSelected,
  IssueViewClosed,
} from "../../events/events.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async ({ payload }, { emit, send }) => {
    const outcome = await send(CreateIssue.create(payload), { await: true });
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

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});
