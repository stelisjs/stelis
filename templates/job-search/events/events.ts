import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  ChatRef,
  Facets,
  JobAd,
  JobAdFoundPayload,
  JobAdRow,
  JobAdsView,
  JobFile,
  JobNum,
  JobStatus,
  JobTab,
  ScenarioInfo,
  SearchNum,
  Thread,
} from "./schema.ts";

export const SearchSaved = event(
  "SearchSaved",
  z.object({
    searchNum: SearchNum,
    name: z.string(),
    criteria: z.string(),
    active: z.boolean(),
  }),
);

export const JobAdFound = event("JobAdFound", JobAdFoundPayload);

export const JobAdChecked = event(
  "JobAdChecked",
  z.object({ jobNum: JobNum, duplicateOf: JobNum.optional() }),
);

export const JobAdStatusSet = event(
  "JobAdStatusSet",
  z.object({ jobNum: JobNum, status: JobStatus }),
);

export const JobThreadOpened = event(
  "JobThreadOpened",
  z.object({
    jobNum: JobNum,
    thread: Thread,
    title: z.string(),
    company: z.string(),
    directory: z.string(),
    branch: z.string(),
    worktree: z.string(),
  }),
);

export const PageOpened = uiEvent(
  "PageOpened",
  z.object({
    page: z.enum(["jobs", "job", "searches", "session"]),
    jobNum: JobNum.optional(),
    searchNum: SearchNum.optional(),
    tab: JobTab.optional(),
    file: z.string().optional(),
    runId: z.string().optional(),
  }),
);

export const JobAdsViewChanged = uiEvent("JobAdsViewChanged", JobAdsView);

export const JobAdsRead = uiEvent(
  "JobAdsRead",
  z.object({
    view: JobAdsView,
    rows: z.array(JobAdRow),
    total: z.number(),
    facets: Facets,
  }),
);

export const ColumnVisibilityChanged = uiEvent(
  "ColumnVisibilityChanged",
  z.object({ hidden: z.array(z.string()) }),
);

export const JobRead = uiEvent("JobRead", z.object({ job: JobAd }));

export const ScenariosRead = uiEvent(
  "ScenariosRead",
  z.object({
    scenarios: z.array(ScenarioInfo),
    searchScenarios: z.array(ScenarioInfo),
  }),
);

export const CommandFailed = uiEvent(
  "CommandFailed",
  z.object({ id: z.string(), reason: z.string() }),
);

export const NoticeDismissed = uiEvent(
  "NoticeDismissed",
  z.object({ id: z.string() }),
);

export const SessionWatched = uiEvent(
  "SessionWatched",
  z.object({ runId: z.string() }),
);

export const SessionClosed = uiEvent("SessionClosed", z.object({}));

export const ChatOpened = uiEvent("ChatOpened", ChatRef);

export const ChatMinimized = uiEvent("ChatMinimized", ChatRef);

export const ChatClosed = uiEvent("ChatClosed", ChatRef);

export const JobFilesRead = uiEvent(
  "JobFilesRead",
  z.object({ jobNum: JobNum, files: z.array(JobFile) }),
);

export const JobFileRead = uiEvent(
  "JobFileRead",
  z.object({
    jobNum: JobNum,
    path: z.string(),
    mediaType: z.string(),
    modifiedAt: z.string(),
    content: z.string(),
  }),
);

export const JobFileOpened = uiEvent(
  "JobFileOpened",
  z.object({ jobNum: JobNum, path: z.string(), modifiedAt: z.string() }),
);

export const ScenarioToggled = uiEvent(
  "ScenarioToggled",
  z.object({ jobNum: JobNum, scenario: z.string() }),
);

export const FileTreeResized = uiEvent(
  "FileTreeResized",
  z.object({ width: z.number() }),
);
