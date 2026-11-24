import { defineUiHandler } from "stelisjs/events";
import {
  CloseIssue,
  CreateIssue,
  DismissNotice,
  FollowPath,
  ListScenarios,
  LoadDiff,
  LoadScenarios,
  NewIssue,
  OpenIssue,
  OpenThread,
  ReadDiff,
} from "../../commands/commands.ts";
import {
  DiffRead,
  IssueClosed,
  IssueOpened,
  NoticeDismissed,
  ScenariosRead,
  ThreadOpened,
} from "../../events/events.ts";
import { IssueRef } from "../../events/schema.ts";
import { routeOf } from "./route.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async (_, { emit, sendCommand }) => {
    const outcome = await sendCommand(CreateIssue.create({}));
    if (outcome.status === "done") {
      await emit(IssueOpened.create(IssueRef.parse(outcome.result)));
    }
  },
});

export const openIssue = defineUiHandler({
  trigger: OpenIssue,
  handler: async ({ payload }, { emit }) => {
    await emit(IssueOpened.create(payload));
  },
});

export const openThread = defineUiHandler({
  trigger: OpenThread,
  handler: async ({ payload }, { emit }) => {
    await emit(ThreadOpened.create(payload));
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
    const { selected, ...route } = routeOf(payload.path);
    await emit(
      selected === undefined
        ? IssueClosed.create({})
        : IssueOpened.create({ issueNum: selected, ...route }),
    );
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
