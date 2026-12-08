import { event, uiEvent, WorkflowDescription } from "stelisjs/events";
import { z } from "zod";
import {
  Facets,
  JobAd,
  JobAdFoundPayload,
  JobAdRow,
  JobAdsView,
  JobFile,
  JobNum,
  JobStatus,
  jobStream,
  JobTab,
  SearchNum,
  Workspace,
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

export const CvUploaded = event(
  "CvUploaded",
  z.object({ path: z.string(), filename: z.string() }),
);

export const JobAdFound = event("JobAdFound", JobAdFoundPayload, {
  stream: ({ jobNum }) => jobStream(jobNum),
});

export const JobAdChecked = event(
  "JobAdChecked",
  z.object({ jobNum: JobNum, duplicateOf: JobNum.optional() }),
  { stream: ({ jobNum }) => jobStream(jobNum) },
);

export const JobAdStatusSet = event(
  "JobAdStatusSet",
  z.object({ jobNum: JobNum, status: JobStatus }),
  { stream: ({ jobNum }) => jobStream(jobNum) },
);

export const JobAdInterestSet = event(
  "JobAdInterestSet",
  z.object({ jobNum: JobNum, interested: z.boolean() }),
  { stream: ({ jobNum }) => jobStream(jobNum) },
);

export const JobWorktreeAdded = event(
  "JobWorktreeAdded",
  z.object({
    jobNum: JobNum,
    title: z.string(),
    company: z.string(),
    workspace: Workspace,
  }),
  { stream: ({ jobNum }) => jobStream(jobNum) },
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

export const JobRead = uiEvent("JobRead", z.object({ job: JobAd }));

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

export const FileTreeResized = uiEvent(
  "FileTreeResized",
  z.object({ width: z.number() }),
);

export const WorkflowsRead = uiEvent(
  "WorkflowsRead",
  z.object({ workflows: z.array(WorkflowDescription) }),
);
