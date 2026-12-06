import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  FoundAd,
  JobAd,
  JobAdFields,
  JobAdsPage,
  JobAdsView,
  JobFile,
  JobFileContent,
  JobNum,
  JobRef,
  JobStart,
  JobStatus,
  JobTab,
  SearchNum,
  TREE_WIDTH,
} from "../events/schema.ts";

const DESCRIPTION_START = "The first 400 characters of the description.";

export const AddJobAd = command(
  "AddJobAd",
  JobAdFields.describe(
    "Add a job ad you found and return its `jobNum`. Look for its URL with `SearchJobAds` first and skip an ad that is there.",
  ),
  { result: JobRef },
);

export const SearchJobAds = query(
  "SearchJobAds",
  z
    .object({
      text: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "Words to find in the title, company, location, stack or description; every word must match.",
        ),
      url: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe("The exact URL of an ad."),
      limit: z.number().int().min(1).max(100).default(20),
    })
    .refine(({ text, url }) => text !== undefined || url !== undefined, {
      message: "Give a text, a URL or both.",
    })
    .describe(
      "Find job ads by words or by URL, newest first. `duplicateOf` names the ad that one repeats.",
    ),
  { result: z.object({ ads: z.array(FoundAd) }) },
);

export const ListUncheckedJobAds = query(
  "ListUncheckedJobAds",
  z
    .object({})
    .describe(
      "List the job ads not yet checked for duplicates, oldest first, each with the start of its description.",
    ),
  {
    result: z.object({
      ads: z.array(
        z.object({
          jobNum: JobNum,
          title: z.string(),
          company: z.string(),
          location: z.string().optional(),
          country: z.string().optional(),
          url: z.string(),
          postedAt: z.string().optional(),
          description: z.string().describe(DESCRIPTION_START),
        }),
      ),
    }),
  },
);

export const CheckJobAd = command(
  "CheckJobAd",
  z
    .object({
      jobNum: JobNum,
      duplicateOf: JobNum.optional().describe(
        "The older ad of the same position at the same company; leave it out for an ad that is unique.",
      ),
    })
    .describe(
      "Mark a job ad as checked: unique, or a duplicate of an older ad that is itself no duplicate.",
    ),
);

export const GetJobAd = query(
  "GetJobAd",
  z
    .object({ jobNum: JobNum })
    .describe(
      "Read a job ad in full: its fields, its description, the ads that repeat it, and the job's directory once it has a worktree.",
    ),
  { result: JobAd },
);

export const ListSearches = query(
  "ListSearches",
  z
    .object({})
    .describe("List the active searches with their names and criteria."),
  {
    result: z.object({
      searches: z.array(
        z.object({
          searchNum: SearchNum,
          name: z.string(),
          criteria: z.string(),
        }),
      ),
    }),
  },
);

export const SaveSearch = command(
  "SaveSearch",
  z
    .object({
      searchNum: SearchNum.optional().describe(
        "The search to change; leave it out to add one.",
      ),
      name: z
        .string()
        .trim()
        .min(1)
        .describe("A short name, such as Senior TypeScript, remote EU."),
      criteria: z
        .string()
        .trim()
        .min(1)
        .describe(
          "What to look for in a few sentences: the role, seniority, stack, places and remote.",
        ),
      active: z.boolean().describe("Whether the searches run it."),
    })
    .describe("Add a search, or change one by its `searchNum`."),
  { result: z.object({ searchNum: SearchNum }) },
);

export const RunSearches = command("RunSearches", z.object({}));

export const UploadCv = command(
  "UploadCv",
  z.object({ attachmentId: z.string(), filename: z.string().min(1) }),
);

export const ReadCv = command(
  "ReadCv",
  z.object({}).describe("Turn the uploaded CV into searches again."),
);

export const SetJobAdStatus = command(
  "SetJobAdStatus",
  z.object({ jobNum: JobNum, status: JobStatus }),
);

export const StartApplication = command("StartApplication", JobStart);

export const AddJobWorktree = command("AddJobWorktree", JobRef);

export const ListJobFiles = query("ListJobFiles", JobRef, {
  result: z.object({ files: z.array(JobFile) }),
});

export const ReadJobFile = query(
  "ReadJobFile",
  z.object({ jobNum: JobNum, path: z.string().min(1) }),
  { result: JobFileContent },
);

export const Compile = command("Compile", JobRef);

export const Commit = command("Commit", JobRef);

export const ListJobAds = query("ListJobAds", JobAdsView, {
  result: JobAdsPage,
});

export const OpenJobs = uiCommand("OpenJobs", z.object({}));

export const OpenJob = uiCommand("OpenJob", JobRef);

export const OpenSearches = uiCommand(
  "OpenSearches",
  z.object({ searchNum: SearchNum.optional() }),
);

export const FollowPath = uiCommand(
  "FollowPath",
  z.object({ path: z.string() }),
);

export const ChangeJobAdsView = uiCommand("ChangeJobAdsView", JobAdsView);

export const ChangeColumnVisibility = uiCommand(
  "ChangeColumnVisibility",
  z.object({ hidden: z.array(z.string()) }),
);

export const LoadJobAds = uiCommand("LoadJobAds", JobAdsView);

export const LoadJob = uiCommand("LoadJob", JobRef);

export const LoadJobFiles = uiCommand("LoadJobFiles", JobRef);

export const LoadJobFile = uiCommand(
  "LoadJobFile",
  z.object({ jobNum: JobNum, path: z.string() }),
);

export const OpenJobTab = uiCommand(
  "OpenJobTab",
  z.object({ jobNum: JobNum, tab: JobTab }),
);

export const OpenJobFile = uiCommand(
  "OpenJobFile",
  z.object({ jobNum: JobNum, path: z.string() }),
);

export const ResizeFileTree = uiCommand(
  "ResizeFileTree",
  z.object({ width: z.number().int().min(TREE_WIDTH.min).max(TREE_WIDTH.max) }),
);

export const DismissNotice = uiCommand(
  "DismissNotice",
  z.object({ id: z.string() }),
);

export const WatchSession = uiCommand(
  "WatchSession",
  z.object({ runId: z.string() }),
);

export const CloseSession = uiCommand("CloseSession", z.object({}));

export const LoadWorkflows = uiCommand("LoadWorkflows", z.object({}));

export const OpenRun = uiCommand(
  "OpenRun",
  z.object({ workflow: z.string(), run: z.string() }),
);

export const OpenAssistant = uiCommand(
  "OpenAssistant",
  z.object({ channel: z.string().optional() }),
);
