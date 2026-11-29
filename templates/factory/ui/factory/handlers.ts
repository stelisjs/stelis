import { defineUiHandler, SendChannelMessage } from "stelisjs/events";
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
  WriteDraft,
} from "../../commands/commands.ts";
import {
  DiffRead,
  DraftOpened,
  IssueClosed,
  IssueCreated,
  IssueOpened,
  NoticeDismissed,
  ScenariosRead,
  ThreadOpened,
} from "../../events/events.ts";
import { routeOf } from "./route.ts";
import { BOT } from "./view.ts";

export const newIssue = defineUiHandler({
  trigger: NewIssue,
  handler: async (_, { emit }) => {
    await emit(DraftOpened.create({}));
  },
});

export const writeDraft = defineUiHandler({
  trigger: WriteDraft,
  handler: async ({ payload }, { emit, sendCommand }) => {
    const outcome = await sendCommand(CreateIssue.create({}));
    const created = outcome.caused.find(IssueCreated.is);
    if (outcome.status !== "done" || created === undefined) {
      throw new Error(outcome.reason ?? "The issue was not created.");
    }
    const { issueNum, thread } = created.payload;
    await emit(IssueOpened.create({ issueNum }));
    if (thread !== undefined) {
      await sendCommand(
        SendChannelMessage.create({
          bot: BOT,
          channelId: thread.channelId,
          threadId: thread.threadId,
          content: payload.text,
        }),
        { await: false },
      );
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
