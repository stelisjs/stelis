import {
  defineUiHandler,
  ListWorkflows,
  OpenChannel,
  OpenChatWindow,
  ShowChat,
} from "stelisjs/events";
import {
  ChangeColumnVisibility,
  CloseSession,
  ChangeJobAdsView,
  DismissNotice,
  FollowPath,
  GetJobAd,
  ListJobAds,
  ListJobFiles,
  LoadJob,
  LoadJobAds,
  LoadJobFile,
  LoadJobFiles,
  LoadWorkflows,
  OpenAssistant,
  OpenJob,
  OpenJobFile,
  OpenJobs,
  OpenJobTab,
  OpenRun,
  OpenSearches,
  ReadJobFile,
  ResizeFileTree,
  WatchSession,
} from "../../commands/commands.ts";
import {
  ColumnVisibilityChanged,
  FileTreeResized,
  JobAdsRead,
  JobAdsViewChanged,
  JobFileOpened,
  JobFileRead,
  JobFilesRead,
  JobRead,
  NoticeDismissed,
  PageOpened,
  SessionClosed,
  SessionWatched,
  WorkflowsRead,
} from "../../events/events.ts";
import { ASSISTANT } from "../../events/schema.ts";
import { routeOf } from "./route.ts";

export const openJobs = defineUiHandler({
  trigger: OpenJobs,
  handler: async (_, { emit }) => {
    await emit(PageOpened.create({ page: "jobs" }));
  },
});

export const openJob = defineUiHandler({
  trigger: OpenJob,
  handler: async ({ payload: { jobNum } }, { emit }) => {
    await emit(PageOpened.create({ page: "job", jobNum, tab: "overview" }));
  },
});

export const openJobTab = defineUiHandler({
  trigger: OpenJobTab,
  handler: async ({ payload: { jobNum, tab } }, { emit }) => {
    await emit(PageOpened.create({ page: "job", jobNum, tab }));
  },
});

export const openJobFile = defineUiHandler({
  trigger: OpenJobFile,
  handler: async ({ payload: { jobNum, path } }, { emit, query }) => {
    await emit(
      PageOpened.create({ page: "job", jobNum, tab: "files", file: path }),
    );
    const file = await query(ReadJobFile.create({ jobNum, path }));
    await emit(JobFileRead.create({ jobNum, ...file }));
    await emit(
      JobFileOpened.create({ jobNum, path, modifiedAt: file.modifiedAt }),
    );
  },
});

export const resizeFileTree = defineUiHandler({
  trigger: ResizeFileTree,
  handler: async ({ payload }, { emit }) => {
    await emit(FileTreeResized.create(payload));
  },
});

export const loadJobFiles = defineUiHandler({
  trigger: LoadJobFiles,
  handler: async ({ payload: { jobNum } }, { emit, query }) => {
    const { files } = await query(ListJobFiles.create({ jobNum }));
    await emit(JobFilesRead.create({ jobNum, files }));
  },
});

export const loadJobFile = defineUiHandler({
  trigger: LoadJobFile,
  handler: async ({ payload }, { emit, query }) => {
    const file = await query(ReadJobFile.create(payload));
    await emit(JobFileRead.create({ jobNum: payload.jobNum, ...file }));
  },
});

export const openSearches = defineUiHandler({
  trigger: OpenSearches,
  handler: async ({ payload }, { emit }) => {
    await emit(PageOpened.create({ page: "searches", ...payload }));
  },
});

export const followPath = defineUiHandler({
  trigger: FollowPath,
  handler: async ({ payload }, { emit }) => {
    await emit(PageOpened.create(routeOf(payload.path)));
  },
});

export const changeJobAdsView = defineUiHandler({
  trigger: ChangeJobAdsView,
  handler: async ({ payload }, { emit }) => {
    await emit(JobAdsViewChanged.create(payload));
  },
});

export const changeColumnVisibility = defineUiHandler({
  trigger: ChangeColumnVisibility,
  handler: async ({ payload }, { emit }) => {
    await emit(ColumnVisibilityChanged.create(payload));
  },
});

export const loadJobAds = defineUiHandler({
  trigger: LoadJobAds,
  handler: async ({ payload }, { emit, query }) => {
    const listed = await query(ListJobAds.create(payload));
    await emit(JobAdsRead.create({ ...listed, view: payload }));
  },
});

export const loadJob = defineUiHandler({
  trigger: LoadJob,
  handler: async ({ payload }, { emit, query }) => {
    await emit(JobRead.create({ job: await query(GetJobAd.create(payload)) }));
  },
});

export const dismissNotice = defineUiHandler({
  trigger: DismissNotice,
  handler: async ({ payload }, { emit }) => {
    await emit(NoticeDismissed.create(payload));
  },
});

export const watchSession = defineUiHandler({
  trigger: WatchSession,
  handler: async ({ payload }, { emit }) => {
    await emit(SessionWatched.create(payload));
  },
});

export const closeSession = defineUiHandler({
  trigger: CloseSession,
  handler: async (_, { emit }) => {
    await emit(SessionClosed.create({}));
  },
});

export const loadWorkflows = defineUiHandler({
  trigger: LoadWorkflows,
  handler: async (_, { emit, query }) => {
    const { workflows } = await query(ListWorkflows.create({}));
    await emit(WorkflowsRead.create({ workflows }));
  },
});

export const openRun = defineUiHandler({
  trigger: OpenRun,
  handler: async ({ payload }, { sendCommand }) => {
    await sendCommand(ShowChat.create({ screen: "workflows", ...payload }));
  },
});

export const openAssistant = defineUiHandler({
  trigger: OpenAssistant,
  handler: async ({ payload }, { sendCommand }) => {
    if (payload.channel !== undefined) {
      await sendCommand(OpenChatWindow.create({ channel: payload.channel }));
      return;
    }
    const { result, reason } = await sendCommand(
      OpenChannel.create({ bot: ASSISTANT }),
    );
    const channel = result?.["channelId"];
    if (typeof channel !== "string") {
      throw new Error(reason ?? "The assistant's direct message did not open.");
    }
    await sendCommand(OpenChatWindow.create({ channel }));
  },
});
