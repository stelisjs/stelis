import { defineUiHandler } from "stelisjs/events";
import {
  CloseIssue,
  DismissNotice,
  FollowPath,
  ListScenarios,
  LoadDiff,
  LoadScenarios,
  NewIssue,
  OpenIssue,
  ReadDiff,
} from "../../commands/commands.ts";
import {
  DiffRead,
  DraftOpened,
  IssueClosed,
  IssueOpened,
  NoticeDismissed,
  ScenariosRead,
} from "../../events/events.ts";
import { routeOf } from "./route.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async (_, { emit }) => {
    await emit(DraftOpened.create({}));
  },
});

export const openIssue = defineUiHandler({
  trigger: OpenIssue,
  handler: async ({ payload }, { emit }) => {
    await emit(IssueOpened.create(payload));
  },
});

export const closeIssue = defineUiHandler({
  trigger: CloseIssue,
  handler: async (_, { emit }) => {
    await emit(IssueClosed.create({}));
  },
});

export const followPath = defineUiHandler({
  trigger: FollowPath,
  handler: async ({ payload }, { emit }) => {
    const { selected, draft, ...route } = routeOf(payload.path);
    if (selected !== undefined) {
      await emit(IssueOpened.create({ issueNum: selected, ...route }));
    } else if (draft) {
      await emit(DraftOpened.create({}));
    } else {
      await emit(IssueClosed.create({}));
    }
  },
});

export const loadDiff = defineUiHandler({
  trigger: LoadDiff,
  handler: async ({ payload }, { emit, query }) => {
    const { files } = await query(ReadDiff.create(payload));
    await emit(DiffRead.create({ ...payload, files }));
  },
});

export const loadScenarios = defineUiHandler({
  trigger: LoadScenarios,
  handler: async (_, { emit, query }) => {
    await emit(ScenariosRead.create(await query(ListScenarios.create({}))));
  },
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});
