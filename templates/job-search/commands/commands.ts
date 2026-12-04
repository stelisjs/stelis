import { command, query, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  ChatRef,
  FoundAd,
  JobAd,
  JobAdFields,
  JobAdsPage,
  JobAdsView,
  JobFile,
  JobFileContent,
  JobNum,
  JobRef,
  JobStatus,
  JobTab,
  ScenarioInfo,
  SearchNum,
  Thread,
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
      "Read a job ad in full: its fields, its description, the ads that repeat it, and the job's directory once it has a thread.",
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
  z.object({
    searchNum: SearchNum.optional(),
    name: z.string().trim().min(1),
    criteria: z.string().trim().min(1),
    active: z.boolean(),
  }),
  { result: z.object({ searchNum: SearchNum }) },
);

export const RunSearches = command(
  "RunSearches",
  z.object({ scenarios: z.array(z.string()).min(1).optional() }),
);

export const StopSearches = command("StopSearches", z.object({}));

export const SetJobAdStatus = command(
  "SetJobAdStatus",
  z.object({ jobNum: JobNum, status: JobStatus }),
);

export const OpenJobThread = command("OpenJobThread", JobRef, {
  result: Thread,
});

export const ListScenarios = query("ListScenarios", z.object({}), {
  result: z.object({
    scenarios: z.array(ScenarioInfo),
    searchScenarios: z.array(ScenarioInfo),
  }),
});

export const StartWorkflow = command(
  "StartWorkflow",
  z.object({ jobNum: JobNum, scenarios: z.array(z.string()).min(1) }),
);

export const StopWorkflow = command("StopWorkflow", JobRef);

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

export const LoadScenarios = uiCommand("LoadScenarios", z.object({}));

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

export const ToggleScenario = uiCommand(
  "ToggleScenario",
  z.object({ jobNum: JobNum, scenario: z.string() }),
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

export const OpenChat = uiCommand("OpenChat", ChatRef);

export const MinimizeChat = uiCommand("MinimizeChat", ChatRef);

export const CloseChat = uiCommand("CloseChat", ChatRef);
