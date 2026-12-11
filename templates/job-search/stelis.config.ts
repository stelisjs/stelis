import {
  channelHandlers,
  channelSnapshots,
  executeCliCommandHandler,
  local,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import { cvWorkflow, jobWorkflow, searchWorkflow } from "./bots/workflows.ts";
import * as commands from "./commands/commands.ts";
import * as events from "./events/events.ts";
import addJobAd from "./handlers/addJobAd.ts";
import addJobWorktree from "./handlers/addJobWorktree.ts";
import checkJobAd from "./handlers/checkJobAd.ts";
import getJobAd from "./handlers/getJobAd.ts";
import listJobAds from "./handlers/listJobAds.ts";
import listJobFiles from "./handlers/listJobFiles.ts";
import listSearches from "./handlers/listSearches.ts";
import listUncheckedJobAds from "./handlers/listUncheckedJobAds.ts";
import readCv from "./handlers/readCv.ts";
import readJobFile from "./handlers/readJobFile.ts";
import runSearches from "./handlers/runSearches.ts";
import saveSearch from "./handlers/saveSearch.ts";
import searchJobAds from "./handlers/searchJobAds.ts";
import setJobAdInterest from "./handlers/setJobAdInterest.ts";
import setJobAdStatus from "./handlers/setJobAdStatus.ts";
import startApplication from "./handlers/startApplication.ts";
import uploadCv from "./handlers/uploadCv.ts";
import commitHandler from "./handlers/commit.ts";
import compileHandler from "./handlers/compile.ts";
import { assistant, seededBots } from "./bots/bots.ts";
import { jobSearch } from "./job-search.config.ts";
import { researchInterestingJobs } from "./process-managers/research.ts";
import { runSchedule } from "./process-managers/searches.ts";
import { jobNumbers } from "./projections/jobNumbers.ts";
import { jobSearchProjection } from "./projections/jobSearch.ts";
import { jobs } from "./read-models/jobs.ts";

export default {
  api: local({
    db: process.env.JOB_SEARCH_DB,
    port: Number(process.env.JOB_SEARCH_PORT ?? 4254),
  }),
  events,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    addJobAd,
    checkJobAd,
    setJobAdStatus,
    setJobAdInterest,
    searchJobAds,
    listUncheckedJobAds,
    listJobAds,
    getJobAd,
    listSearches,
    saveSearch,
    runSearches,
    uploadCv,
    readCv,
    startApplication,
    addJobWorktree,
    listJobFiles,
    readJobFile,
    compileHandler,
    commitHandler,
  ],
  processManagers: { runSchedule, researchInterestingJobs },
  readModels: { jobs },
  cacheProjections: [jobSearchProjection, jobNumbers],
  agents: {
    claude: {
      cwd: jobSearch.target,
      pluginDirs: ["plugin"],
      allowedTools: [
        "Skill",
        "WebSearch",
        "WebFetch",
        "Agent(web-fetch)",
        "Read",
        "Write",
        "Edit",
        "Glob",
        "Grep",
      ],
    },
  },
  botTemplates: [assistant],
  seedData: seededBots,
  workflows: [cvWorkflow, searchWorkflow, jobWorkflow],
  mcp: {
    tools: [
      commands.AddJobAd,
      commands.SearchJobAds,
      commands.ListUncheckedJobAds,
      commands.CheckJobAd,
      commands.GetJobAd,
      commands.ListSearches,
      commands.SaveSearch,
      commands.StartApplication,
      commands.RunSearches,
      commands.ReadCv,
    ],
  },
  ui: [
    {
      port: Number(process.env.JOB_SEARCH_UI_PORT ?? 4256),
      entrypoint: "./ui/job-search",
      snapshots: { page: jobSearchProjection, ...channelSnapshots },
    },
    {
      port: Number(process.env.JOB_SEARCH_CHAT_UI_PORT ?? 4258),
      entrypoint: "./ui/chat",
      snapshots: channelSnapshots,
    },
  ],
} satisfies StelisConfig;
